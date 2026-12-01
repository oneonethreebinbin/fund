/** 基金分析核心指标（纯函数，无 DB / 环境依赖，可单测） */

export interface NavPoint {
  date: string;
  nav: number;
}

export interface AnalyticsCore {
  /** 区间收益（小数，供基准超额计算复用） */
  returnRatio: number;
  returnPct: string;
  annualizedPct: string;
  maxDrawdownPct: string;
  currentDrawdownPct: string;
  /** 日收益样本 < 20 时为 null，不伪造 0 */
  sharpe: string | null;
  volatilityPct: string | null;
  calmar: string | null;
  winRatePct: string | null;
}

export function pct(value: number | null): string | null {
  return value === null ? null : (value * 100).toFixed(4);
}

/**
 * 口径：日收益 r_i = nav_i / nav_{i-1} - 1；
 * 年化 = (1 + r)^(365 / 日历天数) - 1；回撤 = max((peak - v)/peak)；
 * 夏普 = mean(dailyR - dailyRf) / stddev(dailyR) * sqrt(252)。
 * 数据不足（<2 条或含非正净值）时返回 null，由调用方返回空指标。
 */
export function computeAnalyticsCore(navs: NavPoint[], riskFreeRatePct: string): AnalyticsCore | null {
  if (navs.length < 2 || navs.some((n) => !Number.isFinite(n.nav) || n.nav <= 0)) return null;

  const first = navs[0]!;
  const last = navs[navs.length - 1]!;
  const r = last.nav / first.nav - 1;
  const calendarDays = Math.max(
    1,
    Math.round((new Date(last.date).getTime() - new Date(first.date).getTime()) / 86400000)
  );

  // 回撤
  let peak = navs[0]!.nav;
  let maxDd = 0;
  for (const n of navs) {
    if (n.nav > peak) peak = n.nav;
    const dd = (peak - n.nav) / peak;
    if (dd > maxDd) maxDd = dd;
  }

  // 夏普（基于日收益）
  const dailyReturns: number[] = [];
  for (let i = 1; i < navs.length; i++) {
    dailyReturns.push(navs[i]!.nav / navs[i - 1]!.nav - 1);
  }
  const core: AnalyticsCore = {
    returnRatio: r,
    returnPct: pct(r)!,
    annualizedPct: pct(Math.pow(1 + r, 365 / calendarDays) - 1)!,
    maxDrawdownPct: pct(maxDd)!,
    currentDrawdownPct: pct((peak - last.nav) / peak)!,
    sharpe: null,
    volatilityPct: null,
    calmar: null,
    winRatePct: null,
  };

  if (dailyReturns.length >= 20) {
    const rfDaily = Number(riskFreeRatePct) / 100 / 252;
    const excess = dailyReturns.map((x) => x - rfDaily);
    const mean = excess.reduce((a, b) => a + b, 0) / excess.length;
    const variance = excess.reduce((a, b) => a + (b - mean) ** 2, 0) / (excess.length - 1);
    const sd = Math.sqrt(variance);
    core.sharpe = sd > 0 ? (mean / sd * Math.sqrt(252)).toFixed(4) : null;

    // 年化波动率与日胜率（同区间原始日收益）
    const rawMean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const rawVar = dailyReturns.reduce((a, b) => a + (b - rawMean) ** 2, 0) / (dailyReturns.length - 1);
    core.volatilityPct = pct(Math.sqrt(rawVar) * Math.sqrt(252))!;
    const wins = dailyReturns.filter((x) => x > 0).length;
    core.winRatePct = (wins / dailyReturns.length * 100).toFixed(2);

    // 卡玛比率：年化收益 / 区间最大回撤
    const annualized = Number(core.annualizedPct) / 100;
    core.calmar = maxDd > 0 ? (annualized / maxDd).toFixed(4) : null;
  }

  return core;
}
