/**
 * 前端交易日历缓存（纯展示用：计算「15:00 后提交将按下一交易日确认」的提示日期）。
 *
 * 节假日以服务端 GET /api/meta/trading-calendar 为唯一来源，前端不再各存一份，
 * 避免两处维护漂移后「提示的日期」和「实际入库的日期」对不上。
 * 真正的入库日期由服务端计算（transactions / dca 的 afterCutoff），这里只影响文案。
 */
import { api } from '@/api';

let holidays: Set<string> | null = null;

/** 日历是否已从服务端加载（false 时退化为「只跳过周末」） */
export function calendarLoaded(): boolean {
  return holidays !== null;
}

/** 应用启动时调用一次；失败保持未加载状态，不影响任何操作 */
export async function loadTradingCalendar(): Promise<void> {
  try {
    const data = await api.tradingCalendar();
    if (Array.isArray(data.holidays) && data.holidays.length) {
      holidays = new Set(data.holidays);
    }
  } catch {
    /* 拿不到就按工作日估算，升级为真实日历后自动生效 */
  }
}

function isTradingDate(date: Date): boolean {
  const d = date.getUTCDay();
  if (d === 0 || d === 6) return false;
  return !holidays?.has(date.toISOString().slice(0, 10));
}

/** 给定日期（YYYY-MM-DD）的下一个交易日：跳过周末与节假日 */
export function nextTradingDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  do {
    d.setUTCDate(d.getUTCDate() + 1);
  } while (!isTradingDate(d));
  return d.toISOString().slice(0, 10);
}
