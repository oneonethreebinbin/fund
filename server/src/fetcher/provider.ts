import type { HoldingsSnapshot, IndexHistoryResult, NavFetchResult } from './eastmoney.js';

/**
 * Provider 接口：业务层只依赖此抽象，不依赖具体上游。
 * 测试时注入 fixture 实现；上游变更时只需替换实现。
 */
export interface FundDataProvider {
  fetchFundNav(code: string): Promise<NavFetchResult>;
  /** 最近几期报告期重仓股快照，最新在前 */
  fetchFundHoldingsHistory(code: string): Promise<HoldingsSnapshot[]>;
  fetchIndexHistory(indexCode: string): Promise<IndexHistoryResult>;
}
