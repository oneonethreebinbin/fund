import type { AlertMetric } from '../contracts/index.js';

/**
 * 计算提醒指标时读取的净值行数上限。
 * 净值只保留 2020-01-01 起的数据（约 6 年 ≈ 1470 个交易日），取 2000 行即覆盖全部入库历史；
 * 这样 drawdown / new_high 里的「历史高点」才是真的全部历史，而不是最近一年半。
 */
export const ALERT_METRIC_NAV_LIMIT = 2000;

export interface NavRowForMetric {
  nav_date: Date;
  unit_nav: string;
  daily_return: string | null;
}

/**
 * 由「按 nav_date 倒序」的净值序列计算提醒指标当前值。
 * 告警检查与盯守日报共用同一套口径，避免两处数值不一致。
 */
export function computeAlertMetric(rows: NavRowForMetric[], metric: AlertMetric): number | null {
  if (!rows.length) return null;
  const latest = rows[0]!;
  if (metric === 'daily_change') {
    return latest.daily_return !== null ? Number(latest.daily_return) : null;
  }
  if (metric === 'nav') return Number(latest.unit_nav);

  if (metric === 'ma_deviation') {
    // 偏离 60 日均线：正值高于均线，负值低于均线（%）
    const window = rows.slice(0, 60).map((r) => Number(r.unit_nav));
    if (window.length < 20) return null;
    const ma = window.reduce((a, b) => a + b, 0) / window.length;
    return ma > 0 ? (Number(latest.unit_nav) / ma - 1) * 100 : null;
  }

  if (metric === 'volatility20') {
    // 近 20 个交易日日收益标准差年化（%）
    const seq = rows.slice(0, 21).map((r) => Number(r.unit_nav)).reverse();
    if (seq.length < 12) return null;
    const rets: number[] = [];
    for (let i = 1; i < seq.length; i++) rets.push(seq[i]! / seq[i - 1]! - 1);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
    return Math.sqrt(variance) * Math.sqrt(252) * 100;
  }

  if (metric === 'streak_down' || metric === 'streak_up') {
    // 连续下跌/上涨天数：从最新一天沿 daily_return 往回数，遇 0 或缺失即断
    const wantDown = metric === 'streak_down';
    let count = 0;
    for (const row of rows) {
      const r = row.daily_return !== null ? Number(row.daily_return) : null;
      if (r === null || r === 0) break;
      if (wantDown ? r < 0 : r > 0) count += 1;
      else break;
    }
    return count;
  }

  if (metric === 'new_high') {
    // 距历史最高净值的距离（%）：0 表示正处新高，方向用 below（如 ≤1% 视为接近新高）
    let max = 0;
    for (const row of rows) {
      const v = Number(row.unit_nav);
      if (v > max) max = v;
    }
    if (max <= 0) return null;
    return (1 - Number(latest.unit_nav) / max) * 100;
  }

  if (metric === 'period_return') {
    // 近 20 个交易日累计涨跌幅（%），可正可负
    const seq = rows.slice(0, 21).map((r) => Number(r.unit_nav)).reverse();
    if (seq.length < 2 || seq[0]! <= 0) return null;
    return (seq[seq.length - 1]! / seq[0]! - 1) * 100;
  }

  if (metric === 'ma_cross') {
    // MA5 相对 MA20 的偏离（%）：正值 = 金叉状态，负值 = 死叉状态，方向 above/below + 阈值 0
    const seq = rows.slice(0, 20).map((r) => Number(r.unit_nav)).reverse();
    if (seq.length < 20) return null;
    const ma5 = seq.slice(-5).reduce((a, b) => a + b, 0) / 5;
    const ma20 = seq.reduce((a, b) => a + b, 0) / 20;
    return ma20 > 0 ? (ma5 / ma20 - 1) * 100 : null;
  }

  // drawdown：按 nav_date 升序追踪历史最高点，取最大回撤百分比（入参为倒序，需反转为时间顺序）
  let peak = 0;
  let dd = 0;
  for (const row of [...rows].reverse()) {
    const v = Number(row.unit_nav);
    if (v > peak) peak = v;
    const cur = (peak - v) / peak;
    if (cur > dd) dd = cur;
  }
  return dd * 100;
}
