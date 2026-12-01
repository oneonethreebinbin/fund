/** 交易日历与 A 股交易时段（纯函数，无 DB / 环境依赖，可单测） */

/** 交易日历（简化版：周末休市 + 内置 2025-2026 法定节假日集合，可维护扩展） */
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

export function isTradingDate(date: Date): boolean {
  const d = date.getUTCDay();
  if (d === 0 || d === 6) return false;
  return !HOLIDAYS.has(date.toISOString().slice(0, 10));
}

export function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 以 Asia/Shanghai（固定 UTC+8，无夏令时）计算当前日期与当日分钟数 */
export function shanghaiClock(now = new Date()): { date: string; weekday: number; minutes: number } {
  const d = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  return {
    date: d.toISOString().slice(0, 10),
    weekday: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

/** A 股交易时段：工作日 09:30–11:30、13:00–15:00（法定节假日除外） */
export function isTradingSession(now = new Date()): boolean {
  const { date, weekday, minutes } = shanghaiClock(now);
  if (weekday === 0 || weekday === 6) return false;
  if (HOLIDAYS.has(date)) return false;
  return (minutes >= 9 * 60 + 30 && minutes <= 11 * 60 + 30) || (minutes >= 13 * 60 && minutes <= 15 * 60);
}
