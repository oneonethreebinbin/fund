import { NotFoundError, ConflictError } from '../../lib/errors.js';
import { pool } from '../../db/pool.js';
import { logger } from '../../lib/logger.js';
import { mapFundType } from '../../lib/fundType.js';
import { pct, computeAnalyticsCore } from '../../lib/analytics.js';
import { fetchFundNav, fetchFundHoldingsHistory, fetchFundProfile } from '../../fetcher/eastmoney.js';
import { saveNavRows, saveHoldingsSnapshots } from '../../jobs/fetchNavJob.js';
import { PERIOD_DAYS, windowStart } from '../../lib/periodWindow.js';
import { fundsRepository } from './repository.js';
import type { AddFundResultDTO, AnalyticsDTO, FundDTO, FundProfileDTO, FundType, NavHistoryDTO, PeriodReturnDTO } from '../../contracts/index.js';

export const CALCULATION_VERSION = 'v1.0.0';
export const RISK_FREE_RATE_PCT = '1.5'; // 年化无风险利率（%），口径固化并随结果返回

function toFundDTO(row: { code: string; name: string; type: FundType; manager: string | null; company: string | null }): FundDTO {
  return { code: row.code, name: row.name, type: row.type, manager: row.manager, company: row.company };
}

/** 分时段区间收益：from 为日历日起点，取首条不早于该日的净值作基点 */
function returnSince(navs: { date: string; nav: number }[], from: Date): string | null {
  const last = navs[navs.length - 1]!;
  const idx = navs.findIndex((n) => new Date(n.date).getTime() >= from.getTime());
  if (idx < 0 || idx >= navs.length - 1) return null;
  return pct(last.nav / navs[idx]!.nav - 1);
}

function buildPeriodReturns(navs: { date: string; nav: number }[]): PeriodReturnDTO[] {
  if (navs.length < 2) return [];
  const lastDate = new Date(navs[navs.length - 1]!.date);
  const cal = (days: number) => new Date(lastDate.getTime() - days * 86400000);
  return [
    { key: 'p1w', label: '近1周', returnPct: returnSince(navs, cal(7)) },
    { key: 'p1m', label: '近1月', returnPct: returnSince(navs, cal(30)) },
    { key: 'p3m', label: '近3月', returnPct: returnSince(navs, cal(91)) },
    { key: 'p6m', label: '近6月', returnPct: returnSince(navs, cal(183)) },
    { key: 'ytd', label: '今年以来', returnPct: returnSince(navs, new Date(lastDate.getFullYear(), 0, 1)) },
    { key: 'p1y', label: '近1年', returnPct: returnSince(navs, cal(365)) },
    { key: 'p3y', label: '近3年', returnPct: returnSince(navs, cal(1095)) },
  ];
}

export const fundsService = {
  async listFunds(type?: FundType): Promise<FundDTO[]> {
    const rows = await fundsRepository.list(type);
    return rows.map(toFundDTO);
  },

  /** 添加前预览：按代码查档案，标注是否已在监测列表 */
  async lookupFund(code: string): Promise<FundProfileDTO> {
    const profile = await fetchFundProfile(code);
    if (!profile) throw new NotFoundError(`基金 ${code}`);
    const existing = await fundsRepository.getByCode(code);
    return {
      code: profile.code,
      name: profile.name,
      type: mapFundType(profile.typeText),
      typeText: profile.typeText,
      manager: profile.manager,
      company: profile.company,
      exists: Boolean(existing),
    };
  },

  /**
   * 添加基金：档案入 funds 表，随后回填历史净值与最新重仓股。
   * 净值/重仓股抓取失败不回滚基金本身（每日同步任务会自动补齐），结果中如实返回回填量。
   */
  async addFund(code: string): Promise<AddFundResultDTO> {
    const existing = await fundsRepository.getByCode(code);
    if (existing) throw new ConflictError(`基金 ${code}（${existing.name}）已在监测列表中`);

    const profile = await fetchFundProfile(code);
    if (!profile) throw new NotFoundError(`基金 ${code}`);

    const type = mapFundType(profile.typeText);
    const inserted = await pool.query(
      `INSERT INTO funds (code, name, type, manager, company) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING`,
      [code, profile.name, type, profile.manager, profile.company]
    );
    if (!inserted.rowCount) throw new ConflictError(`基金 ${code} 刚刚被添加，请刷新列表`);

    // 默认基准：权益/混合/指数基金用沪深300作为超额收益对比基准（后续可按跟踪指数细化）
    if (type === 'equity' || type === 'hybrid' || type === 'index') {
      await pool.query(
        `INSERT INTO fund_benchmarks (fund_code, index_code, effective_from) VALUES ($1, '000300', CURRENT_DATE)
         ON CONFLICT (fund_code, index_code, effective_from) DO NOTHING`,
        [code]
      );
    }

    let navCount = 0;
    let navFrom: string | null = null;
    try {
      const result = await fetchFundNav(code);
      navCount = await saveNavRows(pool, code, result);
      navFrom = result.nav[0]?.navDate ?? null;
    } catch (err) {
      logger.warn({ err, code }, '新基金净值回填失败，将由每日同步任务补齐');
    }

    let holdingsCount = 0;
    let holdingsReportDate: string | null = null;
    try {
      const snapshots = await fetchFundHoldingsHistory(code);
      holdingsCount = await saveHoldingsSnapshots(pool, snapshots);
      holdingsReportDate = snapshots[0]?.reportDate ?? null;
    } catch (err) {
      logger.warn({ err, code }, '新基金重仓股抓取失败，将由每日同步任务补齐');
    }

    const fund = await fundsRepository.getByCode(code);
    if (!fund) throw new NotFoundError(`基金 ${code}`);
    return { fund: toFundDTO(fund), navCount, navFrom, holdingsCount, holdingsReportDate };
  },

  async getNavHistory(code: string, start: string | null, end: string | null, limit = 500): Promise<NavHistoryDTO> {
    const fund = await fundsRepository.getByCode(code);
    if (!fund) throw new NotFoundError(`基金 ${code}`);
    const rows = await fundsRepository.getNavHistory(code, start, end, Math.min(limit, 2000));
    const items = rows.map((r) => ({
      navDate: r.nav_date.toISOString().slice(0, 10),
      unitNav: r.unit_nav,
      accumNav: r.accum_nav,
      dailyReturn: r.daily_return,
    }));
    return { code, asOfDate: items[0]?.navDate ?? null, items: items.reverse() };
  },

  /**
   * 分析指标：区间收益、年化、最大回撤、当前回撤、夏普、超额。
   * 区间口径：1m/3m/1y/3y 按自然日回推（30/91/365/1095 天），与分时段收益一致。
   * 口径：内部均为 ratio；日收益 r_i = nav_i / nav_{i-1} - 1；
   * 年化 = (1 + r)^(365 / 日历天数) - 1；回撤 = max((peak - v)/peak)；
   * 夏普 = mean(dailyR - dailyRf) / stddev(dailyR) * sqrt(252)。
   * 数据不足时对应字段返回 null，不伪造 0。
   */
  async getAnalytics(code: string, period: '1m' | '3m' | '1y' | '3y'): Promise<AnalyticsDTO> {
    const fund = await fundsRepository.getByCode(code);
    if (!fund) throw new NotFoundError(`基金 ${code}`);
    // 一次取满 1300 条：区间指标用选中窗口计算，分时段收益用完整序列
    const allRows = await fundsRepository.getNavSeriesAsc(code, 1300);
    const full = allRows.map((r) => ({ date: r.nav_date.toISOString().slice(0, 10), nav: Number(r.unit_nav) }));
    // 区间窗口按自然日回推，与「分时段收益」同口径；不要回退到全量，否则指标会静默变成「成立以来」
    const lastDate = full.length ? full[full.length - 1]!.date : null;
    const navs = lastDate ? full.filter((n) => n.date >= windowStart(lastDate, PERIOD_DAYS[period])) : [];

    const base: AnalyticsDTO = {
      asOfDate: lastDate,
      calculationVersion: CALCULATION_VERSION,
      sampleCount: navs.length,
      returnPct: null,
      annualizedPct: null,
      maxDrawdownPct: null,
      currentDrawdownPct: null,
      sharpe: null,
      volatilityPct: null,
      calmar: null,
      winRatePct: null,
      periodReturns: buildPeriodReturns(full),
      benchmarkIndexCode: null,
      benchmarkReturnPct: null,
      excessReturnPct: null,
      riskFreeRatePct: RISK_FREE_RATE_PCT,
    };
    if (navs.length < 2 || navs.some((n) => !Number.isFinite(n.nav) || n.nav <= 0)) return base;

    // 核心指标为纯函数（lib/analytics.ts，有单测覆盖口径）
    const core = computeAnalyticsCore(navs, RISK_FREE_RATE_PCT);
    if (!core) return base;
    const { returnRatio, ...metrics } = core;
    Object.assign(base, metrics);
    const r = returnRatio;

    // 超额收益：基准由 fund_benchmarks 有效期关系决定，不默认沪深300。
    // 指数按「与基金相同的自然日窗口」取，而不是按行数取末 N 条 ——
    // 基金停牌/延迟披露时两者交易日数不同，按行数对齐会让基准起点错位。
    const bench = await fundsRepository.getBenchmark(code);
    if (bench) {
      const idxRows = await fundsRepository.getIndexSeriesByDateRange(
        bench.indexCode,
        navs[0]!.date,
        navs[navs.length - 1]!.date
      );
      if (idxRows.length >= 2) {
        const br = Number(idxRows[idxRows.length - 1]!.close) / Number(idxRows[0]!.close) - 1;
        base.benchmarkIndexCode = bench.indexCode;
        base.benchmarkReturnPct = pct(br);
        base.excessReturnPct = pct(r - br);
      }
    }
    return base;
  },
};
