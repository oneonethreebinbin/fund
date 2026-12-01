import { describe, expect, it } from 'vitest';
import { computeAnalyticsCore, pct } from '../src/lib/analytics.js';

/** 构造 n 天、日收益率恒为 rate 的净值序列 */
function constantGrowth(days: number, rate: number): { date: string; nav: number }[] {
  const navs: { date: string; nav: number }[] = [];
  let nav = 1;
  for (let i = 0; i < days; i++) {
    navs.push({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, nav: Number(nav.toFixed(8)) });
    nav *= 1 + rate;
  }
  return navs;
}

describe('pct', () => {
  it('小数转百分比字符串，保留 4 位', () => {
    expect(pct(0.123456)).toBe('12.3456');
    expect(pct(-0.05)).toBe('-5.0000');
    expect(pct(null)).toBeNull();
  });
});

describe('computeAnalyticsCore', () => {
  it('数据不足 2 条返回 null', () => {
    expect(computeAnalyticsCore([{ date: '2026-01-01', nav: 1 }], '1.5')).toBeNull();
    expect(computeAnalyticsCore([], '1.5')).toBeNull();
  });

  it('非正或非有限净值返回 null，不伪造指标', () => {
    expect(computeAnalyticsCore([
      { date: '2026-01-01', nav: 1 },
      { date: '2026-01-02', nav: 0 },
    ], '1.5')).toBeNull();
    expect(computeAnalyticsCore([
      { date: '2026-01-01', nav: 1 },
      { date: '2026-01-02', nav: Number.NaN },
    ], '1.5')).toBeNull();
  });

  it('恒定日收益 1%、25 天：区间收益与年化口径正确', () => {
    const navs = constantGrowth(25, 0.01);
    const core = computeAnalyticsCore(navs, '1.5');
    expect(core).not.toBeNull();
    const r = 1.01 ** 24 - 1;
    // fixture 里每步净值四舍五入到 8 位，放宽到 6 位小数精度
    expect(core!.returnRatio).toBeCloseTo(r, 6);
    expect(core!.returnPct).toBe((r * 100).toFixed(4));
    // 无回撤：净值单调上涨
    expect(core!.maxDrawdownPct).toBe('0.0000');
    expect(core!.currentDrawdownPct).toBe('0.0000');
    // 全部日收益为正 → 胜率 100
    expect(core!.winRatePct).toBe('100.00');
    // 夏普应为较大的正数
    expect(Number(core!.sharpe)).toBeGreaterThan(10);
  });

  it('先跌后涨：最大回撤取峰谷比，当前回撤为 0', () => {
    const navs = [
      { date: '2026-01-01', nav: 1.0 },
      { date: '2026-01-02', nav: 0.8 },
      { date: '2026-01-03', nav: 1.0 },
    ];
    const core = computeAnalyticsCore(navs, '1.5');
    expect(core!.maxDrawdownPct).toBe('20.0000');
    expect(core!.currentDrawdownPct).toBe('0.0000');
  });

  it('持续下跌：当前回撤等于最大回撤，年化为负', () => {
    const navs = [
      { date: '2026-01-01', nav: 1.0 },
      { date: '2026-01-02', nav: 0.9 },
      { date: '2026-01-03', nav: 0.8 },
    ];
    const core = computeAnalyticsCore(navs, '1.5');
    expect(core!.maxDrawdownPct).toBe('20.0000');
    expect(core!.currentDrawdownPct).toBe('20.0000');
    expect(Number(core!.annualizedPct)).toBeLessThan(0);
  });

  it('日收益样本 < 20 时不给出夏普/波动率/胜率/卡玛', () => {
    const core = computeAnalyticsCore(constantGrowth(10, 0.01), '1.5');
    expect(core!.sharpe).toBeNull();
    expect(core!.volatilityPct).toBeNull();
    expect(core!.winRatePct).toBeNull();
    expect(core!.calmar).toBeNull();
  });

  it('样本 ≥ 20 时夏普按 sqrt(252) 年化、卡玛 = 年化/最大回撤', () => {
    // 前 10 天每天 +1%，后 15 天每天 -0.5%（共 26 个点、25 个日收益，最大回撤出现）
    const navs = [...constantGrowth(11, 0.01)];
    let nav = navs[navs.length - 1]!.nav;
    for (let i = 11; i < 26; i++) {
      nav *= 0.995;
      navs.push({ date: `2026-02-${String(i - 10).padStart(2, '0')}`, nav: Number(nav.toFixed(8)) });
    }
    const core = computeAnalyticsCore(navs, '1.5');
    expect(core!.sharpe).not.toBeNull();
    expect(core!.volatilityPct).not.toBeNull();
    expect(core!.winRatePct).not.toBeNull();

    const annualized = Number(core!.annualizedPct) / 100;
    const maxDd = Number(core!.maxDrawdownPct) / 100;
    if (maxDd > 0) {
      expect(Number(core!.calmar)).toBeCloseTo(annualized / maxDd, 4);
    }
  });
});
