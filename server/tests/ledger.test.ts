import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { buildLedgers, summarizeLedgers } from '../src/lib/ledger.js';
import type { LedgerNavRow, LedgerTxRow } from '../src/lib/ledger.js';
import type { FundType } from '../src/contracts/index.js';

const tx = (fund_code: string, type: string, shares: string, amount: string, fee = '0'): LedgerTxRow => ({
  fund_code,
  type,
  shares,
  amount,
  fee,
});

const nav = (fund_code: string, unit_nav: string, daily_return: string | null = null): LedgerNavRow => ({
  fund_code,
  nav_date: new Date('2026-01-05T00:00:00Z'),
  unit_nav,
  daily_return,
});

describe('buildLedgers', () => {
  it('buy 累加份额与成本（含手续费）', () => {
    const l = buildLedgers([tx('A', 'buy', '100', '1000', '10')]).get('A')!;
    expect(l.shares.toString()).toBe('100');
    expect(l.costBasis.toString()).toBe('1010');
    expect(l.realized.toString()).toBe('0');
  });

  it('sell 按移动加权成本结转已实现收益并扣减份额', () => {
    const l = buildLedgers([
      tx('A', 'buy', '100', '1000', '10'),
      tx('A', 'sell', '40', '480', '5'),
    ]).get('A')!;
    // avgCost = 1010 / 100 = 10.1；卖出 40 份结转成本 404，收益 480 - 5 - 404 = 71
    expect(l.shares.toString()).toBe('60');
    expect(l.costBasis.toString()).toBe('606');
    expect(l.realized.toString()).toBe('71');
  });

  it('非整除平均成本按 Decimal 精确结转（不产生浮点尾差）', () => {
    const l = buildLedgers([
      tx('A', 'buy', '3', '10', '0'),
      tx('A', 'sell', '1', '4', '0'),
    ]).get('A')!;
    // avgCost = 10/3；卖 1 份后：份额 2、成本 20/3、收益 4 - 10/3 = 2/3
    expect(l.shares.toString()).toBe('2');
    expect(l.costBasis.toFixed(6)).toBe('6.666667');
    expect(l.realized.toFixed(6)).toBe('0.666667');
  });

  it('现金分红计入已实现收益、红利再投只加份额', () => {
    const l = buildLedgers([
      tx('A', 'buy', '100', '1000', '0'),
      tx('A', 'cash_dividend', '0', '50'),
      tx('A', 'reinvest_dividend', '10', '0'),
    ]).get('A')!;
    expect(l.shares.toString()).toBe('110');
    expect(l.costBasis.toString()).toBe('1000');
    expect(l.realized.toString()).toBe('50');
  });

  it('全额赎回后份额与成本归零，realized 保留全部盈亏', () => {
    const l = buildLedgers([
      tx('A', 'buy', '100', '1000', '10'),
      tx('A', 'sell', '100', '1100', '0'),
    ]).get('A')!;
    expect(l.shares.toString()).toBe('0');
    expect(l.costBasis.toString()).toBe('0');
    expect(l.realized.toString()).toBe('90');
  });
});

describe('summarizeLedgers', () => {
  it('组合总收益包含已清仓基金与现金分红的已实现收益', () => {
    const ledgers = buildLedgers([
      // A：全额赎回，已实现 +90，退出持仓
      tx('A', 'buy', '100', '1000', '10'),
      tx('A', 'sell', '100', '1100', '0'),
      // B：仍持有，另有现金分红 60
      tx('B', 'buy', '200', '2000', '0'),
      tx('B', 'cash_dividend', '0', '60'),
    ]);
    const navMap = new Map<string, LedgerNavRow>([['B', nav('B', '11', '1.5')]]);
    const fundMap = new Map<string, { name: string; type: FundType }>([
      ['A', { name: '基金A', type: 'equity' }],
      ['B', { name: '基金B', type: 'hybrid' }],
    ]);

    const s = summarizeLedgers(ledgers, navMap, fundMap, new Map([['B', new Decimal(200)]]));
    expect(s.positions).toHaveLength(1);
    expect(s.positions[0]!.fundCode).toBe('B');
    expect(s.totalCost).toBe('2000.00');
    expect(s.totalValue).toBe('2200.00');
    expect(s.totalRealized).toBe('150.00'); // A:90 + B:60
    // 修复点：totalReturn = 市值 - 成本 + 已实现，而不是漏掉已实现收益
    expect(s.totalReturn).toBe('350.00');
    expect(s.totalReturnPct).toBe('17.50');
  });

  it('无净值时市值与当日盈亏为 null，不伪造收益', () => {
    const ledgers = buildLedgers([tx('A', 'buy', '100', '1000', '0')]);
    const s = summarizeLedgers(
      ledgers,
      new Map(),
      new Map<string, { name: string; type: FundType }>([['A', { name: '基金A', type: 'equity' }]]),
      new Map()
    );
    expect(s.positions[0]!.marketValue).toBeNull();
    expect(s.positions[0]!.dayProfit).toBeNull();
    expect(s.totalValue).toBe('0.00');
    expect(s.totalReturn).toBe('-1000.00');
    expect(s.totalReturnPct).toBe('-100.00');
  });

  it('当日盈亏按「净值日之前已持有份额 × 当日净值涨跌」计算', () => {
    // 持有 100 份，最新净值 11、当日涨 1.5% → 前一净值 11 / 1.015
    const ledgers = buildLedgers([tx('A', 'buy', '100', '1000', '0')]);
    const navMap = new Map<string, LedgerNavRow>([['A', nav('A', '11', '1.5')]]);
    const fundMap = new Map<string, { name: string; type: FundType }>([['A', { name: '基金A', type: 'equity' }]]);
    const s = summarizeLedgers(ledgers, navMap, fundMap, new Map([['A', new Decimal(100)]]));
    // 100 × (11 − 11/1.015) = 16.25615763… → 16.26
    expect(s.positions[0]!.dayProfit).toBe('16.26');
  });

  it('当日买入的份额不计入当日盈亏（避免把当天的涨跌重复算一遍）', () => {
    // 份额 100 全部是当日成交（成交价就是当日净值），当日盈亏应为 0 而不是 100×涨跌
    const ledgers = buildLedgers([tx('A', 'buy', '100', '1000', '0')]);
    const navMap = new Map<string, LedgerNavRow>([['A', nav('A', '11', '-2.78')]]);
    const fundMap = new Map<string, { name: string; type: FundType }>([['A', { name: '基金A', type: 'equity' }]]);
    const s = summarizeLedgers(ledgers, navMap, fundMap, new Map([['A', new Decimal(0)]]));
    expect(s.positions[0]!.dayProfit).toBe('0.00');
  });

  it('当日买入 + 昨日持仓混合时，只按昨仓份额算当日盈亏', () => {
    // 昨仓 100 份 + 当日买入 100 份，最新净值 11、当日 +1.5% → 只有昨仓 100 份参与
    const ledgers = buildLedgers([
      tx('A', 'buy', '100', '1000', '0'),
      tx('A', 'buy', '100', '1100', '0'),
    ]);
    const navMap = new Map<string, LedgerNavRow>([['A', nav('A', '11', '1.5')]]);
    const fundMap = new Map<string, { name: string; type: FundType }>([['A', { name: '基金A', type: 'equity' }]]);
    const s = summarizeLedgers(ledgers, navMap, fundMap, new Map([['A', new Decimal(100)]]));
    expect(s.positions[0]!.shares).toBe('200.00');
    expect(s.positions[0]!.dayProfit).toBe('16.26');
  });
});
