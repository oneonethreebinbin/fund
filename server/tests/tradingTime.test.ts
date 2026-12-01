import { describe, expect, it } from 'vitest';
import { isTradingDate, isTradingSession, shanghaiClock } from '../src/lib/tradingTime.js';

/** 以 UTC 时刻构造：shanghaiClock 按 UTC+8 推算 */
const utc = (iso: string) => new Date(`${iso}Z`);

describe('shanghaiClock', () => {
  it('UTC 00:30 → 上海 08:30', () => {
    const c = shanghaiClock(utc('2026-01-05T00:30:00'));
    expect(c.date).toBe('2026-01-05');
    expect(c.minutes).toBe(8 * 60 + 30);
  });

  it('UTC 16:00 → 上海次日 00:00（日期进位）', () => {
    const c = shanghaiClock(utc('2026-01-05T16:00:00'));
    expect(c.date).toBe('2026-01-06');
    expect(c.minutes).toBe(0);
  });
});

describe('isTradingDate', () => {
  it('工作日为交易日', () => {
    expect(isTradingDate(utc('2026-01-05T00:00:00'))).toBe(true); // 周一
  });

  it('周末不是交易日', () => {
    expect(isTradingDate(utc('2026-01-03T00:00:00'))).toBe(false); // 周六
    expect(isTradingDate(utc('2026-01-04T00:00:00'))).toBe(false); // 周日
  });

  it('内置节假日不是交易日', () => {
    expect(isTradingDate(utc('2026-10-01T00:00:00'))).toBe(false); // 国庆
    expect(isTradingDate(utc('2026-02-17T00:00:00'))).toBe(false); // 春节
  });
});

describe('isTradingSession', () => {
  it('上午开盘区间内为 true（含 09:30 与 11:30 边界）', () => {
    expect(isTradingSession(utc('2026-01-05T01:30:00'))).toBe(true); // 上海 09:30
    expect(isTradingSession(utc('2026-01-05T03:30:00'))).toBe(true); // 上海 11:30
  });

  it('午休为 false', () => {
    expect(isTradingSession(utc('2026-01-05T03:31:00'))).toBe(false);
    expect(isTradingSession(utc('2026-01-05T04:59:00'))).toBe(false);
  });

  it('下午开盘区间内为 true（含 13:00 与 15:00 边界）', () => {
    expect(isTradingSession(utc('2026-01-05T05:00:00'))).toBe(true); // 上海 13:00
    expect(isTradingSession(utc('2026-01-05T07:00:00'))).toBe(true); // 上海 15:00
  });

  it('收盘后为 false', () => {
    expect(isTradingSession(utc('2026-01-05T07:01:00'))).toBe(false);
  });

  it('周末与节假日任何时刻为 false', () => {
    expect(isTradingSession(utc('2026-01-03T02:00:00'))).toBe(false); // 周六盘中
    expect(isTradingSession(utc('2026-10-01T02:00:00'))).toBe(false); // 国庆盘中
  });
});
