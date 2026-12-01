import type { FundType } from '../contracts/index.js';

/** 东财中文分类 → 内部类型：指数与货币优先于股/债（如「指数型-股票」归 index） */
export function mapFundType(typeText: string): FundType {
  if (typeText.includes('指数')) return 'index';
  if (typeText.includes('货币')) return 'money';
  if (typeText.includes('债')) return 'bond';
  if (typeText.includes('混合')) return 'hybrid';
  if (typeText.includes('股票')) return 'equity';
  return 'other';
}
