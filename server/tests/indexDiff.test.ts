import { describe, expect, it } from 'vitest';
import { diffIndexPoints, indexExistingKey } from '../src/lib/indexDiff.js';
import type { IndexPointLite } from '../src/lib/indexDiff.js';

const pt = (
  tradeDate: string,
  close: number,
  amount: number | null = null,
  turnoverRate: number | null = null,
  amplitude: number | null = null,
  indexCode = '000300'
): IndexPointLite => ({
  indexCode,
  indexName: '沪深300',
  tradeDate,
  close,
  changePct: 0.5,
  amount,
  turnoverRate,
  amplitude,
});

const exist = (close: string, amount: string | null = null, turnover: string | null = null, amplitude: string | null = null) =>
  new Map<string, string>([['2026-01-02', indexExistingKey({ close, amount, turnoverRate: turnover, amplitude })]]);

describe('diffIndexPoints', () => {
  it('缺失日期视为新增', () => {
    const incoming = [pt('2026-01-02', 3900), pt('2026-01-03', 3910)];
    expect(diffIndexPoints(incoming, exist('3900.0000')).map((p) => p.tradeDate)).toEqual(['2026-01-03']);
  });

  it('收盘价未变不重写', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28)], exist('3911.2800'))).toEqual([]);
  });

  it('收盘价变化（修正）视为需写入', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.5)], exist('3911.2800'))).toHaveLength(1);
  });

  it('第 4 位小数以内的差异不视为变化（按 NUMERIC(12,4) 口径）', () => {
    // 3911.28004 -> toFixed(4) = 3911.2800，与库内一致，不重写
    expect(diffIndexPoints([pt('2026-01-02', 3911.28004)], exist('3911.2800'))).toEqual([]);
  });

  it('库内为空时全部视为新增', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3900), pt('2026-01-03', 3910)], new Map())).toHaveLength(2);
  });

  it('库内缺成交额（历史存量）而上游有时视为需写入（自愈回填）', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000)], exist('3911.2800'))).toHaveLength(1);
  });

  it('成交额未变不重写', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000)], exist('3911.2800', '382100000000.00'))).toEqual([]);
  });

  it('成交额第 2 位小数以内的差异不视为变化（按 NUMERIC(18,2) 口径）', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000.004)], exist('3911.2800', '382100000000.00'))).toEqual([]);
  });

  it('库内缺换手率（历史存量）而上游有时视为需写入（自愈回填）', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000, 0.61)], exist('3911.2800', '382100000000.00'))).toHaveLength(1);
  });

  it('换手率未变不重写', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000, 0.61)], exist('3911.2800', '382100000000.00', '0.6100'))).toEqual([]);
  });

  it('库内缺振幅而上游有时视为需写入；振幅未变不重写', () => {
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000, 0.61, 2.3)], exist('3911.2800', '382100000000.00', '0.6100'))).toHaveLength(1);
    expect(diffIndexPoints([pt('2026-01-02', 3911.28, 382_100_000_000, 0.61, 2.3)], exist('3911.2800', '382100000000.00', '0.6100', '2.3000'))).toEqual([]);
  });
});
