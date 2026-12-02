/**
 * 前端交易日历（纯展示用：计算 15:00 后提交的净值确认日）
 * 注意：节假日集合需与 server/src/lib/tradingTime.ts 保持同步
 */

export const HOLIDAYS = new Set<string>([
  // 2025
  '2025-01-01', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03', '2025-02-04',
  '2025-04-04', '2025-05-01', '2025-05-02', '2025-05-05', '2025-06-02', '2025-10-01', '2025-10-02',
  '2025-10-03', '2025-10-06', '2025-10-07',
  // 2026
  '2026-01-01', '2026-01-02', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20',
  '2026-04-06', '2026-05-01', '2026-06-01', '2026-09-25', '2026-10-01', '2026-10-02', '2026-10-05',
  '2026-10-06', '2026-10-07',
]);

function isTradingDate(date: Date): boolean {
  const d = date.getUTCDay();
  if (d === 0 || d === 6) return false;
  return !HOLIDAYS.has(date.toISOString().slice(0, 10));
}

/** 给定日期（YYYY-MM-DD）的下一个交易日：跳过周末与节假日 */
export function nextTradingDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  do {
    d.setUTCDate(d.getUTCDate() + 1);
  } while (!isTradingDate(d));
  return d.toISOString().slice(0, 10);
}
