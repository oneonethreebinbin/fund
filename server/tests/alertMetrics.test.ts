import { describe, expect, it } from 'vitest';
import { computeAlertMetric } from '../src/lib/alertMetrics.js';
import type { NavRowForMetric } from '../src/lib/alertMetrics.js';

/** 构造 nav_date 倒序的净值序列（最新在前，与调用方 ORDER BY nav_date DESC 一致） */
function rows(seq: { unit_nav: number; daily_return?: number | null }[]): NavRowForMetric[] {
  // seq 按时间升序给（最旧在前），这里倒过来并补 nav_date
  return seq
    .map((p, i) => ({
      nav_date: new Date(Date.UTC(2026, 0, i + 1)),
      unit_nav: p.unit_nav.toFixed(4),
      daily_return: p.daily_return === undefined ? null : String(p.daily_return),
    }))
    .reverse();
}

describe('computeAlertMetric', () => {
  it('daily_change 取最新一日涨跌幅', () => {
    const r = rows([{ unit_nav: 1.0, daily_return: 1.0 }, { unit_nav: 1.01, daily_return: 2.5 }]);
    expect(computeAlertMetric(r, 'daily_change')).toBeCloseTo(2.5);
  });

  it('nav 取最新单位净值', () => {
    const r = rows([{ unit_nav: 1.0 }, { unit_nav: 2.34 }]);
    expect(computeAlertMetric(r, 'nav')).toBeCloseTo(2.34);
  });

  it('drawdown 按时间升序取最大回撤（峰值不在序列开头也能算对）', () => {
    // 时间顺序（旧→新）：10 → 20 → 5 → 15，最大回撤 = (20-5)/20 = 75%
    const r = rows([{ unit_nav: 10 }, { unit_nav: 20 }, { unit_nav: 5 }, { unit_nav: 15 }]);
    expect(computeAlertMetric(r, 'drawdown')).toBeCloseTo(75);
  });

  it('streak_down 从最新一日往回数连续下跌天数', () => {
    // 时间顺序（旧→新）日涨跌：+1, -1, -2, 0, -1 → 最新 -1 连续下跌 1 天（遇 0 断）
    const r = rows([
      { unit_nav: 1.0, daily_return: 1 },
      { unit_nav: 1.01, daily_return: -1 },
      { unit_nav: 1.0, daily_return: -2 },
      { unit_nav: 0.98, daily_return: 0 },
      { unit_nav: 0.98, daily_return: -1 },
    ]);
    expect(computeAlertMetric(r, 'streak_down')).toBe(1);
  });

  it('new_high 返回距历史最高净值的距离（%）', () => {
    const r = rows([{ unit_nav: 100 }, { unit_nav: 90 }, { unit_nav: 85 }]);
    // 最高 100，最新 85 → (1 - 85/100)*100 = 15
    expect(computeAlertMetric(r, 'new_high')).toBeCloseTo(15);
  });

  it('ma_deviation 样本不足 20 条返回 null', () => {
    const seq = Array.from({ length: 10 }, (_, i) => ({ unit_nav: 1 + i * 0.01 }));
    expect(computeAlertMetric(rows(seq), 'ma_deviation')).toBeNull();
  });

  it('数据为空返回 null', () => {
    expect(computeAlertMetric([], 'nav')).toBeNull();
    expect(computeAlertMetric([], 'drawdown')).toBeNull();
  });
});
