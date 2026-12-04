/** 交易日历与 A 股交易时段（纯函数，无 DB / 环境依赖，可单测） */

/** 法定节假日（按年维护，只写 MM-DD；每年国务院公布下一年安排后追加一行） */
const HOLIDAYS_BY_YEAR: Record<string, string[]> = {
  '2025': ['01-01', '01-28', '01-29', '01-30', '01-31', '02-03', '02-04', '04-04', '05-01', '05-02', '05-05', '06-02', '10-01', '10-02', '10-03', '10-06', '10-07'],
  '2026': ['01-01', '01-02', '02-16', '02-17', '02-18', '02-19', '02-20', '04-06', '05-01', '06-01', '09-25', '10-01', '10-02', '10-05', '10-06', '10-07'],
};

/** 平铺后的完整日期集合（供 isTradingDate / isTradingSession 使用） */
export const HOLIDAYS = new Set<string>(
  Object.entries(HOLIDAYS_BY_YEAR).flatMap(([year, mmdd]) => mmdd.map((d) => `${year}-${d}`))
);

/** 日历覆盖到的年份（升序）与覆盖末年 */
export function tradingCalendarCoverage(): { years: string[]; endYear: number } {
  const years = Object.keys(HOLIDAYS_BY_YEAR).sort();
  return { years, endYear: Number(years[years.length - 1] ?? 0) };
}

/**
 * 日历是否即将过期：进入覆盖末年且距年底 ≤ 45 天时返回 true，
 * 提醒维护者补充下一年度的节假日，避免静默把节假日当天盘。
 */
export function isTradingCalendarStale(now = new Date()): boolean {
  const { endYear } = tradingCalendarCoverage();
  if (endYear === 0) return true;
  const end = new Date(`${endYear}-12-31T00:00:00Z`);
  const warnFrom = end.getTime() - 45 * 86400000;
  return now.getTime() >= warnFrom;
}

export function isTradingDate(date: Date): boolean {
  const d = date.getUTCDay();
  if (d === 0 || d === 6) return false;
  return !HOLIDAYS.has(date.toISOString().slice(0, 10));
}

/** 把 YYYY-MM-DD 解析为 UTC 零点（项目约定：日期一律按 UTC 零点处理，避免时区偏移） */
export function parseIsoDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00Z`);
}

/** 校验 YYYY-MM-DD 是真实存在的日历日（拒绝 2026-02-30、2026-13-01 等） */
export function isValidIsoDate(dateStr: string): boolean {
  const d = parseIsoDate(dateStr);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateStr;
}

/** 给定日期（YYYY-MM-DD）的下一个交易日：跳过周末与节假日 */
export function nextTradingDate(dateStr: string): string {
  const d = parseIsoDate(dateStr);
  do {
    d.setUTCDate(d.getUTCDate() + 1);
  } while (!isTradingDate(d));
  return d.toISOString().slice(0, 10);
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

/** 全天交易分钟数（上午 + 下午各 120） */
export const FULL_TRADING_MINUTES = 240;

/**
 * 当日已交易分钟数（0–240）：用于量比的分钟口径。
 * 09:30 前为 0，午休按 120 计，15:00 后为满 240；非交易日为 0。
 */
export function elapsedTradingMinutes(now = new Date()): number {
  const { date, weekday, minutes } = shanghaiClock(now);
  if (weekday === 0 || weekday === 6) return 0;
  if (HOLIDAYS.has(date)) return 0;
  const open = 9 * 60 + 30;
  const lunchEnd = 13 * 60;
  const close = 15 * 60;
  if (minutes < open) return 0;
  if (minutes <= 11 * 60 + 30) return minutes - open;
  if (minutes < lunchEnd) return 120;
  if (minutes <= close) return 120 + (minutes - lunchEnd);
  return FULL_TRADING_MINUTES;
}
