import { describe, expect, it } from 'vitest';
import { PERIOD_DAYS, windowStart } from '../src/lib/periodWindow.js';

describe('PERIOD_DAYS', () => {
  it('四个区间都按自然日，且顺序递增', () => {
    expect(PERIOD_DAYS['1m']).toBe(30);
    expect(PERIOD_DAYS['3m']).toBe(91);
    expect(PERIOD_DAYS['1y']).toBe(365);
    expect(PERIOD_DAYS['3y']).toBe(1095);
  });
});

describe('windowStart', () => {
  it('跨月回推', () => {
    expect(windowStart('2026-09-10', 30)).toBe('2026-08-11');
  });

  it('跨年回推', () => {
    expect(windowStart('2026-01-05', 30)).toBe('2025-12-06');
    expect(windowStart('2026-12-02', 365)).toBe('2025-12-02');
    expect(windowStart('2026-12-02', 1095)).toBe('2023-12-03');
  });

  it('闰年 2 月末回推不串日', () => {
    expect(windowStart('2024-03-01', 30)).toBe('2024-01-31');
  });

  it('末日即为锚点，窗口包含末日当天', () => {
    expect(windowStart('2026-09-10', 0)).toBe('2026-09-10');
  });
});
