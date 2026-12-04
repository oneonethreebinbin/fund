/** 展示格式化：金额/净值为后端十进制字符串，这里统一转显示口径 */
import type { AlertMetric } from '@/api/types';

export function fmtMoney(v: string | number | null | undefined, digits = 2): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return '--';
  return n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtNum(v: string | number | null | undefined, digits = 2): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return '--';
  return n.toFixed(digits);
}

export function fmtPct(v: string | number | null | undefined, digits = 2, withSign = true): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return '--';
  const sign = withSign && n > 0 ? '+' : '';
  return `${sign}${n.toFixed(digits)}%`;
}

/** 涨跌色调 class：红涨绿跌 */
export function toneClass(v: string | number | null | undefined): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n === 0) return 'tone-flat';
  return n > 0 ? 'tone-up' : 'tone-down';
}

export const METRIC_LABEL: Record<AlertMetric, string> = {
  daily_change: '单日涨跌幅',
  drawdown: '回撤幅度',
  nav: '单位净值',
  ma_deviation: '偏离60日均线',
  volatility20: '近20日波动率',
  streak_down: '连续下跌天数',
  streak_up: '连续上涨天数',
  new_high: '距历史新高',
  period_return: '近20日累计涨跌',
  ma_cross: 'MA5/MA20交叉',
};

/** 指标数值单位：天数为「天」，净值为空，其余为 % */
export function metricUnit(metric: AlertMetric): string {
  if (metric === 'streak_down' || metric === 'streak_up') return '天';
  if (metric === 'nav') return '';
  return '%';
}

export const DIRECTION_LABEL: Record<string, string> = {
  above: '高于阈值',
  below: '低于阈值',
};

export const TX_TYPE_LABEL: Record<string, string> = {
  buy: '申购',
  sell: '赎回',
  cash_dividend: '现金分红',
  reinvest_dividend: '红利再投',
};

export const FUND_TYPE_LABEL: Record<string, string> = {
  equity: '股票型',
  hybrid: '混合型',
  bond: '债券型',
  index: '指数型',
  money: '货币型',
  other: '其他',
};

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '--';
  return iso.slice(0, 10);
}

/** 成交额按亿元展示（元 → 亿），缺失为 '--' */
export function fmtAmountYi(v: string | number | null | undefined): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return '--';
  return `${(n / 1e8).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}亿`;
}

/** 放量状态标签：≥1.5 显著放量，≥1.2 放量，≤0.8 缩量，其余平量 */
export function volumeLevel(v: string | number | null | undefined): { label: string; cls: string } | null {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 1.5) return { label: '显著放量', cls: 'vol-high' };
  if (n >= 1.2) return { label: '放量', cls: 'vol-up' };
  if (n <= 0.8) return { label: '缩量', cls: 'vol-low' };
  return { label: '平量', cls: 'vol-flat' };
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '--';
  const d = new Date(iso);
  return d.toLocaleString('zh-CN', { hour12: false });
}
