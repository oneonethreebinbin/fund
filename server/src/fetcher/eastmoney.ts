import { env } from '../config/env.js';
import { UpstreamError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/** 统一领域模型：Provider 只负责「请求 + 校验 + 解析」，不写库不碰业务 */
export interface NavPoint {
  navDate: string;
  unitNav: number;
  accumNav: number | null;
  dailyReturn: number | null;
}

export interface StockHolding {
  stockCode: string;
  stockName: string;
  industry: string | null;
  weight: number;
}

export interface NavFetchResult {
  fundCode: string;
  source: string;
  sourceDate: string | null;
  fetchedAt: string;
  parserVersion: string;
  nav: NavPoint[];
}

export const PARSER_VERSION = 'eastmoney-pingzhongdata-v3';
export const HOLDINGS_PARSER_VERSION = 'eastmoney-jjcc-v1';

/** 净值历史只保留近 6 年，控制首次回填与每日抓取的数据量 */
const NAV_HISTORY_START = '2020-01-01';

/** 大盘指数：上证 / 沪深300 / 中证500 / 创业板指 */
export const INDEX_CODES = ['000001', '000300', '000905', '399006'];

const FUND_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  Referer: 'https://fund.eastmoney.com/',
  // 短连接：避免长驻进程的持久连接被上游按连接维度限流
  Connection: 'close',
};
const F10_HEADERS = { ...FUND_HEADERS, Referer: 'https://fundf10.eastmoney.com/' };
const QUOTE_HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Referer: 'https://quote.eastmoney.com/' };

/** 带超时与指数退避重试的 GET */
export async function fetchWithRetry(url: string, retries = 2, headers: Record<string, string> = FUND_HEADERS): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.UPSTREAM_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers });
      if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? new UpstreamError(lastErr.message) : new UpstreamError('unknown');
}

/** 校验：日期不倒退、净值非正即拒绝，不得写入猜测数据 */
export function validateNavSeries(points: NavPoint[]): NavPoint[] {
  const sorted = [...points].sort((a, b) => a.navDate.localeCompare(b.navDate));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.navDate <= sorted[i - 1]!.navDate) {
      throw new UpstreamError('净值日期倒退或重复，拒绝入库');
    }
  }
  const bad = sorted.find((p) => !(p.unitNav > 0));
  if (bad) throw new UpstreamError(`净值非正: ${bad.navDate} = ${bad.unitNav}`);
  return sorted;
}

/**
 * pingzhongdata 的时间戳是「北京时间的零点」（00:00 +08:00 = 前一日 16:00 UTC）。
 * 直接 toISOString 取日期会整体早一天（净值会落到周末上去），必须按东八区换算。
 */
function isoDate(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 解析 pingzhongdata/{code}.js 文本为领域模型 */
export function parsePingzhongdata(code: string, text: string, fetchedAt: string): NavFetchResult {
  const extractVar = (name: string): string | null => {
    const re = new RegExp(`var\\s+${name}\\s*=\\s*(\\[[\\s\\S]*?\\])\\s*;`);
    const m = text.match(re);
    return m?.[1] ?? null;
  };

  const trendRaw = extractVar('Data_netWorthTrend');
  if (!trendRaw) throw new UpstreamError(`基金 ${code} 响应中缺少 Data_netWorthTrend`);
  let trend: { x: number; y: number; equityReturn?: number | null }[];
  try {
    trend = JSON.parse(trendRaw);
  } catch {
    throw new UpstreamError('净值趋势 JSON 解析失败');
  }

  // 累计净值来自 Data_ACWorthTrend：[[时间戳, 累计净值], ...]
  const accumMap = new Map<string, number>();
  const accumRaw = extractVar('Data_ACWorthTrend');
  if (accumRaw) {
    try {
      const rows = JSON.parse(accumRaw) as [number, number | null][];
      for (const [ts, value] of rows) {
        if (Number.isFinite(ts) && value !== null && Number.isFinite(value)) {
          accumMap.set(isoDate(ts), Number(value));
        }
      }
    } catch {
      logger.warn({ code }, '累计净值解析失败，accum_nav 留空');
    }
  }

  const nav: NavPoint[] = trend
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => {
      const navDate = isoDate(p.x);
      return {
        navDate,
        unitNav: p.y,
        accumNav: accumMap.get(navDate) ?? null,
        dailyReturn: p.equityReturn == null ? null : Number(p.equityReturn),
      };
    })
    .filter((p) => p.navDate >= NAV_HISTORY_START);

  const valid = validateNavSeries(nav);

  return {
    fundCode: code,
    source: 'eastmoney:pingzhongdata',
    sourceDate: valid.length ? valid[valid.length - 1]!.navDate : null,
    fetchedAt,
    parserVersion: PARSER_VERSION,
    nav: valid,
  };
}

/** 东财 Provider：抓取基金净值历史（单位净值 + 累计净值） */
export async function fetchFundNav(code: string): Promise<NavFetchResult> {
  const url = `https://fund.eastmoney.com/pingzhongdata/${code}.js`;
  const text = await fetchWithRetry(url);
  return parsePingzhongdata(code, text, new Date().toISOString());
}

/** 基金重仓股快照（来自基金档案「股票投资明细」） */
export interface HoldingsSnapshot {
  fundCode: string;
  reportDate: string | null;
  source: string;
  parserVersion: string;
  items: StockHolding[];
}

/** 从 apidata 的 content 字符串中提取 HTML 表格 */
function extractApidataContent(text: string): string | null {
  const marker = 'content:"';
  const start = text.indexOf(marker);
  if (start < 0) return null;
  const bodyStart = start + marker.length;
  const end = text.indexOf('",arryear', bodyStart);
  if (end < 0) return null;
  return text
    .slice(bodyStart, end)
    .replace(/\\"/g, '"')
    .replace(/\\\//g, '/')
    .replace(/\\r|\\n/g, '');
}

/** 解析 FundArchivesDatas.aspx?type=jjcc 的重仓股表格（只取最新报告期，响应里会同时带出前几个季度） */
/** 解析单张重仓股表格的行为：A股 6 位代码，港股通/QDII 5 位代码 */
function parseJjccTableRows(tableHtml: string): StockHolding[] {
  const items: StockHolding[] = [];
  for (const row of tableHtml.split('<tr>').slice(1)) {
    // A 股为 6 位代码，港股通/QDII 标的为 5 位代码；QDII 行使用 td.toc 而非 td.tor
    const m = /<td>\d+<\/td><td[^>]*><a[^>]*>(\d{6}|\d{5})<\/a><\/td><td[^>]*><a[^>]*>([^<]+)<\/a><\/td>[\s\S]*?<td[^>]*>([\d.]+)%<\/td>/.exec(row);
    if (!m) continue;
    const weight = Number(m[3]);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    items.push({
      stockCode: m[1]!,
      stockName: m[2]!.replace(/\s+/g, ''),
      industry: null,
      weight,
    });
  }
  return items;
}

/**
 * 解析 FundArchivesDatas.aspx?type=jjcc 的全部报告期表格。
 * 响应按报告期倒序带出最近几期（通常 3 期），每张表格前的说明文字里有「截止至」日期。
 */
export function parseJjccHoldingsAll(code: string, text: string): HoldingsSnapshot[] {
  const content = extractApidataContent(text);
  if (!content) throw new UpstreamError(`基金 ${code} 重仓股响应中没有 apidata.content`);

  const starts: number[] = [];
  let idx = content.indexOf('<table');
  while (idx >= 0) {
    starts.push(idx);
    idx = content.indexOf('<table', idx + 1);
  }
  if (!starts.length) throw new UpstreamError(`基金 ${code} 重仓股响应中没有表格`);

  const snapshots: HoldingsSnapshot[] = [];
  for (let i = 0; i < starts.length; i++) {
    const headStart = i === 0 ? 0 : (content.indexOf('</table>', starts[i - 1]!) + '</table>'.length);
    const head = content.slice(headStart, starts[i]!);
    const reportDate = /截止至：<font[^>]*>(\d{4}-\d{2}-\d{2})<\/font>/.exec(head)?.[1] ?? null;
    const tableHtml = content.slice(starts[i]!, content.indexOf('</table>', starts[i]!));
    const items = parseJjccTableRows(tableHtml);
    if (!reportDate || !items.length) continue;
    snapshots.push({ fundCode: code, reportDate, source: 'eastmoney:jjcc', parserVersion: HOLDINGS_PARSER_VERSION, items });
  }
  if (!snapshots.length) throw new UpstreamError(`基金 ${code} 重仓股响应中没有可用的报告期数据`);
  return snapshots;
}

/** 兼容旧调用：只取最新报告期快照 */
export function parseJjccHoldings(code: string, text: string): HoldingsSnapshot {
  return parseJjccHoldingsAll(code, text)[0]!;
}

/** 证券代码 → 东财 secid：5 位为港股，6/9 开头为沪市，其余为深市 */
function stockSecid(code: string): string {
  if (code.length === 5) return `116.${code}`;
  return `${code.startsWith('6') || code.startsWith('9') ? '1' : '0'}.${code}`;
}

/** 指数 secid：创业板指（399xxx）在深市，其余为沪市指数 */
function indexSecid(code: string): string {
  return `${code.startsWith('399') ? '0' : '1'}.${code}`;
}

/** 批量取个股所属行业（东财 f100 字段）；5 位代码按港股处理 */
export async function fetchStockIndustries(codes: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const batchSize = 50;
  for (let i = 0; i < codes.length; i += batchSize) {
    const chunk = codes.slice(i, i + batchSize);
    const secids = chunk.map(stockSecid).join(',');
    const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?secids=${secids}&fields=f12,f100&fltt=2`;
    const text = await fetchWithRetry(url, 2, QUOTE_HEADERS);
    const data = JSON.parse(text) as { data?: { diff?: { f12: string; f100: string | null }[] } };
    for (const d of data.data?.diff ?? []) {
      if (d.f100) result.set(d.f12, d.f100);
    }
  }
  return result;
}

/**
 * 抓取基金最近几期报告期重仓股（响应带出多期），并补齐行业。
 * 行业抓取失败不影响重仓股入库，此时 industry 落库为 null。
 */
export async function fetchFundHoldingsHistory(code: string): Promise<HoldingsSnapshot[]> {
  const url = `https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc&code=${code}&topline=10&year=&month=&rt=${Date.now()}`;
  const text = await fetchWithRetry(url, 2, F10_HEADERS);
  const snapshots = parseJjccHoldingsAll(code, text);
  if (snapshots.length) {
    try {
      const codes = [...new Set(snapshots.flatMap((s) => s.items.map((h) => h.stockCode)))];
      const industries = await fetchStockIndustries(codes);
      for (const s of snapshots) for (const h of s.items) h.industry = industries.get(h.stockCode) ?? null;
    } catch (err) {
      logger.warn({ err, code }, '重仓股行业抓取失败，industry 留空');
    }
  }
  return snapshots;
}

/** 抓取基金最新报告期重仓股（供只需要最新一期的场景） */
export async function fetchFundHoldings(code: string): Promise<HoldingsSnapshot> {
  const snapshots = await fetchFundHoldingsHistory(code);
  return snapshots[0]!;
}

/** 指数日线行情（用于指数卡片、迷你走势与基准对比） */
export interface IndexPoint {
  indexCode: string;
  indexName: string;
  tradeDate: string;
  close: number;
  changePct: number | null;
  /** 当日成交额（元），上游缺失时为 null */
  amount: number | null;
  /** 当日换手率（%），东财 f61，上游缺失时为 null */
  turnoverRate: number | null;
  /** 当日振幅（%），东财 f58 =（最高-最低）/前收盘，上游缺失时为 null */
  amplitude: number | null;
}

export interface IndexHistoryResult {
  indexCode: string;
  points: IndexPoint[];
}

/** 拉取单只指数自 startDate 起的日线收盘价、成交额（f57）、振幅（f58）与换手率（f61），change_pct 由前收盘价计算 */
export async function fetchIndexHistory(indexCode: string, startDate = '2020-01-01'): Promise<IndexHistoryResult> {
  const secid = indexSecid(indexCode);
  const beg = startDate.replace(/-/g, '');
  const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3&fields2=f51,f53,f57,f58,f61&klt=101&fqt=1&beg=${beg}&end=20500101&lmt=3000`;
  const text = await fetchWithRetry(url, 2, QUOTE_HEADERS);
  const data = JSON.parse(text) as { data?: { code: string; name: string; klines?: string[] } };
  const payload = data.data;
  if (!payload?.klines?.length) throw new UpstreamError(`指数 ${indexCode} 未返回 K 线数据`);

  const points: IndexPoint[] = [];
  let prevClose: number | null = null;
  for (const line of payload.klines) {
    const [date, closeRaw, amountRaw, amplitudeRaw, turnoverRaw] = line.split(',');
    const close = Number(closeRaw);
    const amount = Number(amountRaw);
    const amplitude = Number(amplitudeRaw);
    const turnover = Number(turnoverRaw);
    if (!date || !Number.isFinite(close) || close <= 0) continue;
    points.push({
      indexCode: payload.code ?? indexCode,
      indexName: payload.name ?? indexCode,
      tradeDate: date!,
      close,
      changePct: prevClose !== null && prevClose > 0 ? Number((((close - prevClose) / prevClose) * 100).toFixed(4)) : null,
      amount: Number.isFinite(amount) && amount > 0 ? amount : null,
      amplitude: Number.isFinite(amplitude) && amplitude > 0 ? amplitude : null,
      turnoverRate: Number.isFinite(turnover) && turnover > 0 ? turnover : null,
    });
    prevClose = close;
  }
  if (!points.length) throw new UpstreamError(`指数 ${indexCode} K 线解析为空`);
  return { indexCode, points };
}

/** 基金档案（添加基金时的预览与入库来源） */
export interface FundProfile {
  code: string;
  name: string;
  typeText: string;
  company: string | null;
  manager: string | null;
}

interface FundSearchRow {
  CODE?: string;
  NAME?: string;
  CATEGORYDESC?: string;
  FundBaseInfo?: { JJGS?: string; JJJL?: string; FTYPE?: string };
}

/** 按代码查基金档案：搜索接口一次给全名称/分类/公司/基金经理 */
export async function fetchFundProfile(code: string): Promise<FundProfile | null> {
  const url = `https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key=${code}&pageindex=0&pagesize=5`;
  const text = await fetchWithRetry(url, 2, FUND_HEADERS);
  const data = JSON.parse(text) as { Datas?: FundSearchRow[] };
  const hit = data.Datas?.find((d) => d.CODE === code);
  if (!hit?.NAME) return null;

  return {
    code,
    name: hit.NAME,
    typeText: hit.FundBaseInfo?.FTYPE ?? hit.CATEGORYDESC ?? '',
    company: hit.FundBaseInfo?.JJGS ?? null,
    manager: hit.FundBaseInfo?.JJJL ?? null,
  };
}

/** 全量基金目录（检索库数据源，约 2.8 万条，按天缓存） */
export interface FundCatalogItem {
  code: string;
  name: string;
  typeText: string;
  pinyin: string;
  pinyinFull: string;
}

/** 解析 fundcode_search.js：var r = [[code, 拼音缩写, 名称, 分类, 全拼], ...] */
export function parseFundCatalog(text: string): FundCatalogItem[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) throw new UpstreamError('基金目录响应格式异常');
  const rows = JSON.parse(text.slice(start, end + 1)) as unknown[][];
  const items: FundCatalogItem[] = [];
  for (const row of rows) {
    const [rawCode, pinyin, name, typeText, pinyinFull] = row as string[];
    if (!rawCode || !/^\d{6}$/.test(rawCode) || !name) continue;
    items.push({ code: rawCode, name, typeText: typeText ?? '', pinyin: (pinyin ?? '').toLowerCase(), pinyinFull: (pinyinFull ?? '').toLowerCase() });
  }
  if (!items.length) throw new UpstreamError('基金目录解析为空');
  return items;
}

export async function fetchFundCatalog(): Promise<FundCatalogItem[]> {
  const text = await fetchWithRetry('https://fund.eastmoney.com/js/fundcode_search.js', 2);
  return parseFundCatalog(text);
}

/** 排行榜单行：仅保留展示所需字段，缺失值（--/空）一律置 null */
export interface RankFundRow {
  code: string;
  name: string;
  navDate: string;
  unitNav: string | null;
  dayPct: string | null;
  w1Pct: string | null;
  m1Pct: string | null;
  m3Pct: string | null;
  m6Pct: string | null;
  y1Pct: string | null;
  ytdPct: string | null;
  fee: string | null;
}

export interface FundRankResult {
  items: RankFundRow[];
  total: number;
  pageIndex: number;
  fetchedAt: string;
}

/** 排行支持的排序窗口：近3月 / 今年来 / 近1年（sd、ed 为对应统计区间） */
// 排行抓取遇上游临时拒绝(-999)时抛错，由 discovery 服务回退旧缓存
export const RANK_SORTS = ['m3', 'ytd', 'y1'] as const;
export type RankSort = (typeof RANK_SORTS)[number];

function rankSortParams(sort: RankSort, today: Date): { sc: string; sd: string; ed: string } {
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  if (sort === 'y1') return { sc: '1nzf', sd: ymd(new Date(today.getTime() - 365 * 86400000)), ed: ymd(today) };
  if (sort === 'ytd') return { sc: 'jnzf', sd: `${today.getFullYear()}-01-01`, ed: ymd(today) };
  return { sc: '3yzf', sd: ymd(new Date(today.getTime() - 91 * 86400000)), ed: ymd(today) };
}

function pctField(v: string | undefined): string | null {
  if (!v || v === '--' || v === '') return null;
  const n = Number(v.replace('%', ''));
  return Number.isFinite(n) ? v : null;
}

/** rankhandler.aspx 返回未加引号 key 的 JS 对象字面量：先补引号再按 JSON 解析 */
function parseLooseObject(text: string): unknown {
  const jsonified = text.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
  return JSON.parse(jsonified);
}

/** 抓取天天基金开放式基金排行（ft 为东财类型码，见 RANK_FT）。
 *  上游反爬会软限流：返回正常结构但 datas 为空（allNum 仍非零），按指数退避重试。 */
export async function fetchFundRank(ft: string, sort: RankSort, pageIndex: number, pageSize: number): Promise<FundRankResult> {
  const today = new Date();
  const { sc, sd, ed } = rankSortParams(sort, today);
  const url =
    `https://fund.eastmoney.com/data/rankhandler.aspx?op=ph&dt=kf&ft=${ft}&rs=&gs=0&sc=${sc}&st=desc` +
    `&sd=${sd}&ed=${ed}&qdii=&tabSubtype=,,,,,&pi=${pageIndex}&pn=${pageSize}&dx=1&_=${Date.now()}`;

  for (let attempt = 0; ; attempt++) {
    const text = await fetchWithRetry(url, 1);
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new UpstreamError('基金排行响应格式异常');
    const data = parseLooseObject(text.slice(start, end + 1)) as { ErrCode?: number; datas?: string[]; allRecords?: number; allNum?: number; pageIndex?: number };
    if (data.ErrCode === -999) throw new UpstreamError('基金排行接口拒绝访问(-999)，稍后重试');
    if (data.datas?.length) {
      const items = data.datas
        .map((row) => (typeof row === 'string' ? row.split(',') : row))
        .filter((r) => /^\d{6}$/.test(r[0] ?? ''))
        .map((r) => ({
          code: r[0]!,
          name: r[1]!,
          navDate: r[3] ?? '',
          unitNav: pctField(r[4]),
          dayPct: pctField(r[6]),
          w1Pct: pctField(r[7]),
          m1Pct: pctField(r[8]),
          m3Pct: pctField(r[9]),
          m6Pct: pctField(r[10]),
          y1Pct: pctField(r[11]),
          ytdPct: pctField(r[14]),
          fee: pctField(r[19]),
        }));
      return { items, total: data.allRecords ?? items.length, pageIndex: data.pageIndex ?? pageIndex, fetchedAt: new Date().toISOString() };
    }
    if (attempt >= 2) {
      logger.warn({ head: text.slice(0, 800) }, '基金排行连续空 datas，放弃本次抓取');
      return { items: [], total: 0, pageIndex, fetchedAt: new Date().toISOString() };
    }
    await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
  }
}
