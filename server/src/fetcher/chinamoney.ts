import { fetchWithRetry } from './eastmoney.js';
import { UpstreamError } from '../lib/errors.js';

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  Referer: 'https://www.chinamoney.com.cn/',
};

/** 中国货币网国债收益率曲线：日期（YYYY-MM-DD）+ 到期收益率（%） */
export interface BondYieldPoint {
  tradeDate: string;
  yieldPct: number;
}

const PAGE_SIZE = 50; // 上游对 pageSize > 50 返回 403
/** 单次查询上游最多返回约 960 条（全部期限合计），按 75 天日历窗分块规避 */
const CHUNK_DAYS = 75;
const MAX_PAGES_PER_CHUNK = 30;
/** 页间节流：货币网风控对连续快速请求返回 403 */
const PAGE_DELAY_MS = 300;

function addDays(iso: string, days: number): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 中债国债收益率曲线（CYCC000）10 年期到期收益率：按时间窗分块 + pageNum 逐页拉取 */
export async function fetchChina10yYield(startDate: string, endDate: string): Promise<BondYieldPoint[]> {
  const byDate = new Map<string, number>();
  for (let chunkStart = startDate; chunkStart <= endDate; chunkStart = addDays(chunkStart, CHUNK_DAYS)) {
    const chunkEnd = addDays(chunkStart, CHUNK_DAYS - 1) > endDate ? endDate : addDays(chunkStart, CHUNK_DAYS - 1);
    for (let pageNum = 1; pageNum <= MAX_PAGES_PER_CHUNK; pageNum++) {
      const url =
        `https://www.chinamoney.com.cn/ags/ms/cm-u-bk-currency/ClsYldCurvHis` +
        `?lang=CN&reference=1&bondType=CYCC000&termId=10&origTerm=10` +
        `&startDate=${chunkStart.replace(/-/g, '')}&endDate=${chunkEnd.replace(/-/g, '')}` +
        `&pageNum=${pageNum}&pageSize=${PAGE_SIZE}`;
      const text = await fetchWithRetry(url, 2, UA);
      await sleep(PAGE_DELAY_MS);
      const data = JSON.parse(text) as {
        data?: { total?: number } | null;
        records?: { newDateValueCN?: string; yearTermStr?: string; maturityYieldStr?: string }[] | null;
      };
      const records = data.records ?? [];
      for (const r of records) {
        if (r.yearTermStr !== '10.0') continue;
        const y = Number(r.maturityYieldStr);
        if (!r.newDateValueCN || !Number.isFinite(y) || y <= 0) continue;
        byDate.set(r.newDateValueCN, y);
      }
      const total = data.data?.total ?? 0;
      if (records.length === 0 || pageNum * PAGE_SIZE >= total) break;
    }
  }
  if (!byDate.size) throw new UpstreamError('中国货币网区间内无 10 年期国债收益率数据');
  return [...byDate].map(([tradeDate, yieldPct]) => ({ tradeDate, yieldPct }));
}
