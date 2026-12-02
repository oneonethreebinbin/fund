import { describe, expect, it } from 'vitest';
import { diffIndexPoints } from '../src/lib/indexDiff.js';
import type { IndexPointLite } from '../src/lib/indexDiff.js';

const pt = (tradeDate: string, close: number, indexCode = '000300'): IndexPointLite => ({
  indexCode,
  indexName: '沪深300',
  tradeDate,
  close,
  changePct: 0.5,
});

describe('diffIndexPoints', () => {
  it('缺失日期视为新增', () => {
    const incoming = [pt('2026-01-02', 3900), pt('2026-01-03', 3910)];
    const existing = new Map<string, string>([['2026-01-02', '3900.0000']]);
    expect(diffIndexPoints(incoming, existing).map((p) => p.tradeDate)).toEqual(['2026-01-03']);
  });

  it('收盘价未变不重写', () => {
    const incoming = [pt('2026-01-02', 3911.28)];
    const existing = new Map<string, string>([['2026-01-02', '3911.2800']]);
    expect(diffIndexPoints(incoming, existing)).toEqual([]);
  });

  it('收盘价变化（修正）视为需写入', () => {
    const incoming = [pt('2026-01-02', 3911.5)];
    const existing = new Map<string, string>([['2026-01-02', '3911.2800']]);
    expect(diffIndexPoints(incoming, existing)).toHaveLength(1);
  });

  it('第 4 位小数以内的差异不视为变化（按 NUMERIC(12,4) 口径）', () => {
    const incoming = [pt('2026-01-02', 3911.28004)];
    const existing = new Map<string, string>([['2026-01-02', '3911.2800']]);
    // 3911.28004 -> toFixed(4) = 3911.2800，与库内一致，不重写
    expect(diffIndexPoints(incoming, existing)).toEqual([]);
  });

  it('库内为空时全部视为新增', () => {
    const incoming = [pt('2026-01-02', 3900), pt('2026-01-03', 3910)];
    expect(diffIndexPoints(incoming, new Map())).toHaveLength(2);
  });
});
