import { describe, expect, it } from 'vitest';
import { parsePingzhongdata } from '../src/fetcher/eastmoney.js';

/**
 * pingzhongdata 的 x 是「北京时间零点」的毫秒时间戳：
 * 1795968000000 → 2026-11-29T16:00Z → 北京 2026-11-30 00:00，净值日应为 11-30。
 */
const ts = (iso: string) => new Date(iso).getTime();

const buildText = (rows: { iso: string; nav: number; ret: number }[]) => {
  const trend = rows.map((r) => ({ x: ts(r.iso), y: r.nav, equityReturn: r.ret }));
  const accum = rows.map((r) => [ts(r.iso), r.nav]);
  return `var Data_netWorthTrend = ${JSON.stringify(trend)};var Data_ACWorthTrend = ${JSON.stringify(accum)};`;
};

describe('parsePingzhongdata', () => {
  it('按北京时间取净值日，不落到前一天', () => {
    // 北京 11-30 00:00 = UTC 11-29 16:00；北京 12-01 00:00 = UTC 11-30 16:00
    const text = buildText([
      { iso: '2026-11-29T16:00:00Z', nav: 0.9205, ret: 5.2 },
      { iso: '2026-11-30T16:00:00Z', nav: 0.8949, ret: -2.78 },
    ]);
    const r = parsePingzhongdata('011400', text, '2026-12-02T00:00:00.000Z');
    expect(r.nav.map((p) => p.navDate)).toEqual(['2026-11-30', '2026-12-01']);
    expect(r.sourceDate).toBe('2026-12-01');
  });

  it('净值日不会落在周末（真实基金只在交易日披露净值）', () => {
    // 一周五个交易日：2026-11-30(一) ~ 2026-12-04(五)，时间戳为各自北京零点 = 前一日 16:00Z
    const rows = [0, 1, 2, 3, 4].map((i) => ({
      iso: new Date(Date.UTC(2026, 10, 29 + i, 16)).toISOString(),
      nav: 1 + i / 100,
      ret: 0.5,
    }));
    const r = parsePingzhongdata('011400', buildText(rows), '2026-12-05T00:00:00.000Z');
    expect(r.nav.map((p) => p.navDate)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    for (const p of r.nav) {
      const dow = new Date(`${p.navDate}T00:00:00Z`).getUTCDay();
      expect(dow).not.toBe(0);
      expect(dow).not.toBe(6);
    }
  });

  it('累计净值按同一口径对齐', () => {
    const text = buildText([{ iso: '2026-11-30T16:00:00Z', nav: 0.8949, ret: -2.78 }]);
    const r = parsePingzhongdata('011400', text, '2026-12-02T00:00:00.000Z');
    expect(r.nav[0]!.navDate).toBe('2026-12-01');
    expect(r.nav[0]!.accumNav).toBe(0.8949);
  });
});
