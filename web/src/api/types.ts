/** 与 server/src/contracts 保持一致的 DTO 类型（金额/净值均为十进制字符串） */

export type FundType = 'equity' | 'hybrid' | 'bond' | 'index' | 'money' | 'other';
export type TransactionType = 'buy' | 'sell' | 'cash_dividend' | 'reinvest_dividend';
export type AlertMetric =
  | 'daily_change' | 'drawdown' | 'nav' | 'ma_deviation' | 'volatility20'
  | 'streak_down' | 'streak_up' | 'new_high' | 'period_return' | 'ma_cross';
export type AlertDirection = 'above' | 'below';

export interface FundDTO { code: string; name: string; type: FundType; manager: string | null; company: string | null; }

export interface FundProfileDTO {
  code: string;
  name: string;
  type: FundType;
  typeText: string;
  manager: string | null;
  company: string | null;
  exists: boolean;
}

export interface AddFundResultDTO {
  fund: FundDTO;
  navCount: number;
  navFrom: string | null;
  holdingsCount: number;
  holdingsReportDate: string | null;
}

export interface HotFundItemDTO {
  code: string;
  name: string;
  type: FundType;
  typeText: string | null;
  navDate: string;
  unitNav: string | null;
  dayPct: string | null;
  w1Pct: string | null;
  m1Pct: string | null;
  m3Pct: string | null;
  m6Pct: string | null;
  y1Pct: string | null;
  ytdPct: string | null;
  fee: string | null;
  inMonitor: boolean;
}

export interface HotFundListDTO {
  sort: 'm3' | 'ytd' | 'y1';
  page: number;
  total: number;
  updatedAt: string;
  items: HotFundItemDTO[];
}

export interface FundCatalogItemDTO {
  code: string;
  name: string;
  type: FundType;
  typeText: string;
  inMonitor: boolean;
}

export interface FundSearchResultDTO {
  page: number;
  pageSize: number;
  total: number;
  items: FundCatalogItemDTO[];
}
export interface NavItemDTO { navDate: string; unitNav: string; accumNav: string | null; dailyReturn: string | null; }
export interface NavHistoryDTO { code: string; asOfDate: string | null; items: NavItemDTO[]; }
export interface PeriodReturnDTO { key: string; label: string; returnPct: string | null; }
export interface AnalyticsDTO {
  asOfDate: string | null; calculationVersion: string; sampleCount: number;
  returnPct: string | null; annualizedPct: string | null; maxDrawdownPct: string | null;
  currentDrawdownPct: string | null; sharpe: string | null;
  volatilityPct: string | null; calmar: string | null; winRatePct: string | null;
  periodReturns: PeriodReturnDTO[];
  benchmarkIndexCode: string | null; benchmarkReturnPct: string | null; excessReturnPct: string | null;
  riskFreeRatePct: string;
}
export interface TransactionDTO {
  id: number; fundCode: string; fundName: string; type: TransactionType;
  shares: string; amount: string; fee: string; tradeDate: string; settleDate: string | null;
  accountId: string; note: string | null;
}
export interface PositionItemDTO {
  fundCode: string; fundName: string; fundType: FundType; shares: string; costBasis: string;
  latestNav: string | null; navDate: string | null; navStatus: 'confirmed' | 'pending'; marketValue: string | null;
  totalReturn: string | null; totalReturnPct: string | null; dailyReturnPct: string | null; dayProfit: string | null;
}
export interface HoldingsSummaryDTO {
  asOfDate: string | null; totalCost: string; totalInvested: string; totalValue: string; totalReturn: string;
  totalReturnPct: string; dayProfit: string; positions: PositionItemDTO[];
}
export interface IndustryWeightDTO { name: string; weight: string; }
export interface TopStockDTO { stockCode: string; stockName: string; industry: string | null; weight: string; funds: string[]; }

export type SentimentLevel = 'extreme_fear' | 'fear' | 'neutral' | 'greed' | 'extreme_greed';
export interface SentimentComponentDTO { key: string; label: string; value: string; score: number; }
export interface SentimentPointDTO { date: string; score: number; }
export interface MarketSentimentDTO {
  asOf: string | null; score: number | null; level: SentimentLevel; levelLabel: string;
  components: SentimentComponentDTO[]; history: SentimentPointDTO[]; note: string;
}
export interface ConcentrationDTO {
  asOfReportDate: string | null; byIndustry: IndustryWeightDTO[]; topStocks: TopStockDTO[];
  topIndustryPct: string | null; coverageNote: string;
}
export interface AlertDTO {
  id: number; fundCode: string; fundName: string; metric: AlertMetric; direction: AlertDirection;
  threshold: string; enabled: boolean; ruleVersion: number; createdAt: string;
}
export interface AlertEventDTO {
  id: number; alertId: number; fundCode: string; metric: AlertMetric; metricDate: string;
  state: 'entered' | 'exited'; payload: Record<string, unknown>; triggeredAt: string;
  deliveries: { channel: string; status: string; attempts: number }[];
}
export interface IndexQuoteDTO {
  indexCode: string; indexName: string; tradeDate: string; close: string; changePct: string;
  /** 当日成交额（元），存量历史未回填时为 null */
  amount: string | null;
  /** 当日换手率（%），存量历史未回填时为 null */
  turnoverRate: string | null;
  /** 当日振幅（%），存量历史未回填时为 null */
  amplitude: string | null;
  /** 量比：今日每分钟均成交额 ÷ 前 5 日每分钟均额，≥1 为放量，<1 为缩量 */
  volumeRatio: string | null;
}
export interface IndexSeriesDTO { indexCode: string; indexName: string; changePct: string | null; points: { date: string; close: string }[]; }
export interface BenchmarkSeriesDTO {
  code: string; benchmarkIndexCode: string | null;
  items: { date: string; fund: number | null; benchmark: number | null }[];
}
export interface ContributionItemDTO { fundCode: string; fundName: string; amount: string; weightPct: string; }
export interface MonthlyReturnDTO { month: string; pct: string; }
export interface YearlyReturnDTO { year: string; pct: string; }
export interface PortfolioPointDTO {
  date: string; value: string; returnPct: string | null; benchmarkPct: string | null;
}
export interface PortfolioSeriesDTO {
  points: PortfolioPointDTO[]; periodReturns: PeriodReturnDTO[]; benchmarkIndexCode: string;
  contribution: ContributionItemDTO[]; monthlyReturns: MonthlyReturnDTO[];
  yearlyReturns: YearlyReturnDTO[]; drawdown: { date: string; pct: string }[];
}
export interface XirrDTO {
  pct: string | null; startDate: string | null; cashFlowCount: number;
  totalInvested: string; totalReturned: string;
}
export interface AssetAllocationDTO { type: FundType; name: string; value: string; weightPct: string; }
export interface OverlapItemDTO {
  stockCode: string; stockName: string; industry: string | null;
  fundCount: number; weightPct: string; funds: string[];
}
export interface CorrelationDTO { codes: string[]; names: string[]; matrix: (string | null)[][]; }
export interface PortfolioAnalyticsDTO {
  xirr: XirrDTO; assetAllocation: AssetAllocationDTO[];
  overlap: OverlapItemDTO[]; correlation: CorrelationDTO;
}
export interface DashboardDTO {
  summary: HoldingsSummaryDTO; portfolioSeries: PortfolioSeriesDTO; indices: IndexQuoteDTO[];
  indexSeries: IndexSeriesDTO[]; industry: ConcentrationDTO; recentEvents: AlertEventDTO[];
  intraday: PortfolioIntradayDTO;
  dataFreshness: { fundNavAsOf: string | null; lastSyncAt: string | null };
}
/** 盘中估算：按季报前十大重仓股实时涨跌推算；最终净值以基金公司披露为准 */
export interface FundEstimateDTO {
  fundCode: string; asOf: string | null; estChangePct: string | null; coveragePct: string | null;
}
export interface IntradayEstimateDTO extends FundEstimateDTO { fundName: string; }
export interface PortfolioIntradayDTO {
  asOf: string | null; estChangePct: string | null; funds: IntradayEstimateDTO[];
}
/** 盘中分钟点：分时图单点，时间为上海时间 HH:mm */
export interface IntradayMinutePointDTO {
  time: string; portfolioPct: string | null; hs300Pct: string | null;
}
/** 组合分时序列（当日分钟级） */
export interface PortfolioIntradaySeriesDTO {
  asOf: string | null; points: IntradayMinutePointDTO[];
}
/** SSE 推送帧：指数点位 + 各基金盘中估算（3 秒一帧） */
export interface MarketSnapshotDTO {
  asOf: string;
  indices: { indexCode: string; indexName: string; close: number; changePct: number }[];
  funds: { fundCode: string; estChangePct: number; coveragePct: number }[];
}
export interface SyncStatusDTO {
  lastRuns: { jobName: string; status: string; startedAt: string; finishedAt: string | null; error: string | null }[];
  fundNavAsOf: string | null; fundCount: number;
}
export interface PublicUserDTO { id: number; username: string; displayName: string | null; createdAt: string; }
export interface AuthResponseDTO { token: string; user: PublicUserDTO; }
export interface FundHoldingsDTO {
  fundCode: string; reportDate: string | null;
  items: { stockCode: string; stockName: string; industry: string | null; weight: string | null }[];
}
/* ---------- 股债性价比（FED 模型） ---------- */

export interface ValuationPointDTO { date: string; erp: string; bondYield: string; }

export interface MarketValuationDTO {
  asOf: string | null;
  indexName: string;
  pe: string | null;
  earningsYieldPct: string | null;
  bondYieldPct: string | null;
  erpPct: string | null;
  erpPercentile: string | null;
  sampleCount: number;
  history: ValuationPointDTO[];
  note: string;
}

/** 调仓对比：按报告期保留的快照序列，最新在前（最多 4 期） */
export interface FundHoldingsHistoryDTO {
  fundCode: string;
  snapshots: { reportDate: string; items: FundHoldingsDTO['items'] }[];
}

/* ---------- 定投计划 ---------- */

export type DcaFrequency = 'weekly' | 'monthly';
export type DcaOrderStatus = 'pending' | 'confirmed' | 'skipped';

export interface DcaPlanDTO {
  id: number; fundCode: string; fundName: string; accountId: string;
  amount: string; frequency: DcaFrequency; dayOfWeek: number | null; dayOfMonth: number | null;
  startDate: string; endDate: string | null; enabled: boolean; note: string | null;
  nextDueDate: string | null; pendingCount: number; createdAt: string;
}

export interface DcaOrderDTO {
  id: number; planId: number; fundCode: string; fundName: string; accountId: string;
  periodKey: string; dueDate: string; amount: string; status: DcaOrderStatus;
  transactionId: number | null; confirmedAt: string | null;
}

export interface DcaGenerateResultDTO { generated: number; orders: DcaOrderDTO[]; }

/* ---------- 盯守日报 ---------- */

export interface DigestTriggeredItemDTO {
  id: number; alertId: number; fundCode: string; fundName: string; metric: AlertMetric;
  metricLabel: string; metricDate: string; state: 'entered' | 'exited';
  value: string | null; threshold: string; direction: AlertDirection; triggeredAt: string;
}

export interface DigestNearItemDTO {
  alertId: number; fundCode: string; fundName: string; metric: AlertMetric; metricLabel: string;
  direction: AlertDirection; threshold: string; currentValue: string;
  distance: string; distancePct: string; metricDate: string;
}

export interface DigestFundMoveDTO {
  fundCode: string; fundName: string; startNav: string; endNav: string;
  changePct: string; amount: string;
}

export interface DigestDTO {
  asOfDate: string | null;
  window: { days: number; from: string | null; to: string | null };
  triggeredCount: number; exitedCount: number;
  triggered: DigestTriggeredItemDTO[];
  portfolio: {
    value: string; valueChange: string | null; measuredFrom: string | null; returnPct: string | null;
    benchmarkPct: string | null; excessPct: string | null; topMovers: DigestFundMoveDTO[];
  };
  near: DigestNearItemDTO[];
  enabledAlertCount: number;
  dataFreshness: { fundNavAsOf: string | null; lastSyncAt: string | null };
}
