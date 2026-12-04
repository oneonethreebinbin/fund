import { describe, expect, it } from 'vitest';
import { isTradingDate, isTradingSession, isTradingCalendarStale, isValidIsoDate, nextTradingDate, shanghaiClock, tradingCalendarCoverage, elapsedTradingMinutes } from '../src/lib/tradingTime.js';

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

describe('nextTradingDate', () => {
  it('周五 → 下周一', () => {
    expect(nextTradingDate('2026-01-02')).toBe('2026-01-05'); // 周五 → 周一
  });

  it('国庆前最后交易日 15:00 后提交 → 连跳到 10 月 8 日', () => {
    // 2026-09-30 是国庆假期前最后一个工作日，其后国庆连休 + 周末，最近交易日为 10 月 8 日周四
    expect(nextTradingDate('2026-09-30')).toBe('2026-10-08');
  });

  it('中秋节假期 15:00 后提交 → 顺延到节后首个工作日', () => {
    // 2026-09-25 中秋节（周五），周末后 09-28 周一开市
    expect(nextTradingDate('2026-09-25')).toBe('2026-09-28');
  });

  it('普通工作日 → 次日', () => {
    expect(nextTradingDate('2026-01-05')).toBe('2026-01-06'); // 周一 → 周二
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

describe('elapsedTradingMinutes', () => {
  it('开盘前为 0', () => {
    expect(elapsedTradingMinutes(utc('2026-01-05T01:29:00'))).toBe(0); // 上海 09:29
  });

  it('上午盘中按开盘时长计', () => {
    expect(elapsedTradingMinutes(utc('2026-01-05T01:30:00'))).toBe(0); // 09:30 整
    expect(elapsedTradingMinutes(utc('2026-01-05T02:00:00'))).toBe(30); // 10:00
    expect(elapsedTradingMinutes(utc('2026-01-05T03:30:00'))).toBe(120); // 11:30
  });

  it('午休按上午 120 分钟计', () => {
    expect(elapsedTradingMinutes(utc('2026-01-05T04:00:00'))).toBe(120); // 12:00
  });

  it('下午盘中在上午基础上累计', () => {
    expect(elapsedTradingMinutes(utc('2026-01-05T05:30:00'))).toBe(150); // 13:30
    expect(elapsedTradingMinutes(utc('2026-01-05T07:00:00'))).toBe(240); // 15:00 收盘
  });

  it('收盘后为满 240，量比退化为成交额比值', () => {
    expect(elapsedTradingMinutes(utc('2026-01-05T08:00:00'))).toBe(240); // 16:00
  });

  it('周末与节假日为 0', () => {
    expect(elapsedTradingMinutes(utc('2026-01-03T02:00:00'))).toBe(0); // 周六
    expect(elapsedTradingMinutes(utc('2026-10-01T02:00:00'))).toBe(0); // 国庆
  });
});

describe('isValidIsoDate', () => {
  it('真实日历日返回 true', () => {
    expect(isValidIsoDate('2026-01-05')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true); // 闰年 2 月 29
  });

  it('非法日期返回 false（不存在的日/月、格式错误）', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('2025-02-29')).toBe(false); // 非闰年
    expect(isValidIsoDate('2026/01/05')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });
});

describe('tradingCalendarCoverage / isTradingCalendarStale', () => {
  it('返回覆盖年份与末年', () => {
    const c = tradingCalendarCoverage();
    expect(c.years).toEqual(['2025', '2026']);
    expect(c.endYear).toBe(2026);
  });

  it('覆盖末年 45 天窗口之前不告警', () => {
    expect(isTradingCalendarStale(utc('2026-06-01T00:00:00'))).toBe(false);
    expect(isTradingCalendarStale(utc('2026-11-15T00:00:00'))).toBe(false);
  });

  it('覆盖末年距年底 ≤ 45 天时告警', () => {
    expect(isTradingCalendarStale(utc('2026-11-16T00:00:00'))).toBe(true);
    expect(isTradingCalendarStale(utc('2027-01-01T00:00:00'))).toBe(true);
  });
});
