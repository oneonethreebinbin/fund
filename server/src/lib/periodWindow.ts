/**
 * 区间窗口口径：1m / 3m / 1y / 3y 一律按「自然日」回推，与「分时段收益」一致。
 * 历史上前端 analytics 按行数切片（40/100/400 条）、基准对比图按 40/100/250/780 条，
 * 与标签所说的一月/一季/一年对不上（40 个交易日 ≈ 两个月），这里统一成自然日。
 */
export type FundPeriod = '1m' | '3m' | '1y' | '3y';

export const PERIOD_DAYS: Record<FundPeriod, number> = {
  '1m': 30,
  '3m': 91,
  '1y': 365,
  '3y': 1095,
};

/** 以序列末日为锚回推 days 天，返回区间起点（ISO 日期串，可直接按字符串比较） */
export function windowStart(lastIsoDate: string, days: number): string {
  const from = new Date(`${lastIsoDate}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - days);
  return from.toISOString().slice(0, 10);
}
