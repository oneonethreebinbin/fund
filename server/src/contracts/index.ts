/** API DTO 契约：前后端共享的类型口径（金额/净值一律为十进制字符串） */

export type FundType = 'equity' | 'hybrid' | 'bond' | 'index' | 'money' | 'other';
export type TransactionType = 'buy' | 'sell' | 'cash_dividend' | 'reinvest_dividend';
export type AlertMetric =
  | 'daily_change' | 'drawdown' | 'nav' | 'ma_deviation' | 'volatility20'
  | 'streak_down' | 'streak_up' | 'new_high' | 'period_return' | 'ma_cross';
export type AlertDirection = 'above' | 'below';

export interface FundDTO {
  code: string;
  name: string;
  type: FundType;
  manager: string | null;
  company: string | null;
}

/** 添加基金前的档案预览（来自天天基金搜索接口，type 为映射后的内部类型） */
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

/** 热门榜条目（天天基金公开排行，收益率为百分比数字字符串，缺失为 null） */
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

export interface NavItemDTO {
  navDate: string;
  unitNav: string;
  accumNav: string | null;
  dailyReturn: string | null;
}

export interface NavHistoryDTO {
  code: string;
  asOfDate: string | null;
  items: NavItemDTO[];
}

export interface PeriodReturnDTO {
  key: string;
  label: string;
  returnPct: string | null;
}

export interface AnalyticsDTO {
  asOfDate: string | null;
  calculationVersion: string;
  sampleCount: number;
  returnPct: string | null;
  annualizedPct: string | null;
  maxDrawdownPct: string | null;
  currentDrawdownPct: string | null;
  sharpe: string | null;
  volatilityPct: string | null;
  calmar: string | null;
  winRatePct: string | null;
  periodReturns: PeriodReturnDTO[];
  benchmarkIndexCode: string | null;
  benchmarkReturnPct: string | null;
  excessReturnPct: string | null;
  riskFreeRatePct: string;
}

export interface TransactionDTO {
  id: number;
  fundCode: string;
  fundName: string;
  type: TransactionType;
  shares: string;
  amount: string;
  fee: string;
  tradeDate: string;
  settleDate: string | null;
  accountId: string;
  note: string | null;
}

export interface PositionItemDTO {
  fundCode: string;
  fundName: string;
  fundType: FundType;
  shares: string;
  costBasis: string;
  latestNav: string | null;
  navDate: string | null;
  /** 净值公布状态：confirmed=已覆盖最近交易日（√），pending=官方净值未到（估值中） */
  navStatus: 'confirmed' | 'pending';
  marketValue: string | null;
  totalReturn: string | null;
  totalReturnPct: string | null;
  dailyReturnPct: string | null;
  dayProfit: string | null;
}

export interface HoldingsSummaryDTO {
  /** 持仓组合的「最新净值日」：所有持有且有净值数据的基金里最新的 nav_date */
  asOfDate: string | null;
  totalCost: string;
  /** 累计投入本金（所有申购的金额+手续费，含已清仓部分）：totalReturnPct 的分母 */
  totalInvested: string;
  totalValue: string;
  totalReturn: string;
  totalReturnPct: string;
  dayProfit: string;
  positions: PositionItemDTO[];
}

export interface IndustryWeightDTO {
  name: string;
  weight: string;
}

export interface TopStockDTO {
  stockCode: string;
  stockName: string;
  industry: string | null;
  weight: string;
  funds: string[];
}

export interface ConcentrationDTO {
  asOfReportDate: string | null;
  byIndustry: IndustryWeightDTO[];
  topStocks: TopStockDTO[];
  topIndustryPct: string | null;
  coverageNote: string;
}

export interface AlertDTO {
  id: number;
  fundCode: string;
  fundName: string;
  metric: AlertMetric;
  direction: AlertDirection;
  threshold: string;
  enabled: boolean;
  ruleVersion: number;
  createdAt: string;
}

export interface AlertEventDTO {
  id: number;
  alertId: number;
  fundCode: string;
  metric: AlertMetric;
  metricDate: string;
  state: 'entered' | 'exited';
  payload: Record<string, unknown>;
  triggeredAt: string;
  deliveries: { channel: string; status: string; attempts: number }[];
}

export interface IndexQuoteDTO {
  indexCode: string;
  indexName: string;
  tradeDate: string;
  close: string;
  changePct: string;
  /** 当日成交额（元），存量历史未回填时为 null */
  amount: string | null;
  /** 当日换手率（%），存量历史未回填时为 null */
  turnoverRate: string | null;
  /** 当日振幅（%）=（最高-最低）/前收盘，存量历史未回填时为 null */
  amplitude: string | null;
  /** 量比：今日每分钟均成交额 ÷ 前 5 日每分钟均额；盘中按已交易分钟数折算，收盘后=成交额比值；≥1 为放量 */
  volumeRatio: string | null;
}

export interface IndexSeriesDTO {
  indexCode: string;
  indexName: string;
  changePct: string | null;
  points: { date: string; close: string }[];
}

export interface ContributionItemDTO {
  fundCode: string;
  fundName: string;
  amount: string;
  weightPct: string;
}

export interface MonthlyReturnDTO {
  month: string;
  pct: string;
}

export interface YearlyReturnDTO {
  year: string;
  pct: string;
}

export interface PortfolioPointDTO {
  date: string;
  value: string;
  returnPct: string | null;
  benchmarkPct: string | null;
}

export interface PortfolioSeriesDTO {
  points: PortfolioPointDTO[];
  periodReturns: PeriodReturnDTO[];
  benchmarkIndexCode: string;
  contribution: ContributionItemDTO[];
  monthlyReturns: MonthlyReturnDTO[];
  yearlyReturns: YearlyReturnDTO[];
  drawdown: { date: string; pct: string }[];
}

export interface XirrDTO {
  pct: string | null;
  startDate: string | null;
  cashFlowCount: number;
  totalInvested: string;
  totalReturned: string;
}

export interface AssetAllocationDTO {
  type: FundType;
  name: string;
  value: string;
  weightPct: string;
}

export interface OverlapItemDTO {
  stockCode: string;
  stockName: string;
  industry: string | null;
  fundCount: number;
  weightPct: string;
  funds: string[];
}

export interface CorrelationDTO {
  codes: string[];
  names: string[];
  matrix: (string | null)[][];
}

export interface PortfolioAnalyticsDTO {
  xirr: XirrDTO;
  assetAllocation: AssetAllocationDTO[];
  overlap: OverlapItemDTO[];
  correlation: CorrelationDTO;
}

export interface DashboardDTO {
  summary: HoldingsSummaryDTO;
  portfolioSeries: PortfolioSeriesDTO;
  indices: IndexQuoteDTO[];
  indexSeries: IndexSeriesDTO[];
  industry: ConcentrationDTO;
  recentEvents: AlertEventDTO[];
  intraday: PortfolioIntradayDTO;
  dataFreshness: { fundNavAsOf: string | null; lastSyncAt: string | null };
}

/** 盘中估算：按季报前十大重仓股的实时涨跌推算，非官方净值 */
export interface FundEstimateDTO {
  fundCode: string;
  asOf: string | null;
  estChangePct: string | null;
  coveragePct: string | null;
}

export type SentimentLevel = 'extreme_fear' | 'fear' | 'neutral' | 'greed' | 'extreme_greed';

/** 市场情绪子项：value 为指标读数（如「-3.21%」），score 为映射后的 0-100 分 */
export interface SentimentComponentDTO {
  key: string;
  label: string;
  value: string;
  score: number;
}

export interface SentimentPointDTO {
  date: string;
  score: number;
}

/** 市场情绪（恐贪指数，自算）：全部来自沪深300真实收盘价的客观统计 */
export interface MarketSentimentDTO {
  asOf: string | null;
  score: number | null;
  level: SentimentLevel;
  levelLabel: string;
  components: SentimentComponentDTO[];
  /** 最近 60 个交易日分数序列（由历史行情复算） */
  history: SentimentPointDTO[];
  note: string;
}

/* ---------- 股债性价比（FED 模型） ---------- */

/** ERP 历史点：erp 为盈利收益率 − 国债收益率（百分点） */
export interface ValuationPointDTO {
  date: string;
  erp: string;
  bondYield: string;
}

export interface MarketValuationDTO {
  asOf: string | null;
  indexName: string;
  /** 指数市盈率（中证官网官方口径） */
  pe: string | null;
  /** 盈利收益率 = 100/PE（%） */
  earningsYieldPct: string | null;
  /** 10 年期国债到期收益率（%） */
  bondYieldPct: string | null;
  /** 股债利差 ERP = 盈利收益率 − 国债收益率（百分点） */
  erpPct: string | null;
  /** 当前 ERP 在全部入库历史中的分位（0-100），样本不足时为 null */
  erpPercentile: string | null;
  sampleCount: number;
  /** 最近约 1 年 ERP 序列（升序） */
  history: ValuationPointDTO[];
  note: string;
}

/** 调仓对比：按报告期保留的快照序列，最新在前（最多 4 期） */
export interface FundHoldingsSnapshotDTO {
  reportDate: string;
  items: {
    stockCode: string;
    stockName: string | null;
    industry: string | null;
    weight: string | null;
  }[];
}

export interface FundHoldingsHistoryDTO {
  fundCode: string;
  snapshots: FundHoldingsSnapshotDTO[];
}

export interface IntradayEstimateDTO extends FundEstimateDTO {
  fundName: string;
}

export interface PortfolioIntradayDTO {
  asOf: string | null;
  /** 按持仓市值加权的组合估算涨跌（%） */
  estChangePct: string | null;
  funds: IntradayEstimateDTO[];
}

/** 盘中分钟点：分时图单点。时间为上海时间的 HH:mm */
export interface IntradayMinutePointDTO {
  time: string;
  /** 组合按持仓市值加权的估算涨跌（%），该分钟无估算数据时为 null */
  portfolioPct: string | null;
  /** 沪深300 相对昨收涨跌（%），无行情数据时为 null */
  hs300Pct: string | null;
}

export interface PortfolioIntradaySeriesDTO {
  /** 最新分钟点时间（ISO），无数据时为 null */
  asOf: string | null;
  points: IntradayMinutePointDTO[];
}

export interface SyncStatusDTO {
  lastRuns: { jobName: string; status: string; startedAt: string; finishedAt: string | null; error: string | null }[];
  fundNavAsOf: string | null;
  fundCount: number;
  tradingCalendar: { coveredYears: string[]; stale: boolean };
}

export interface PublicUserDTO {
  id: number;
  username: string;
  displayName: string | null;
  createdAt: string;
}

export interface AuthResponseDTO {
  token: string;
  user: PublicUserDTO;
}

/* ---------- 定投计划 ---------- */

export type DcaFrequency = 'weekly' | 'monthly';
export type DcaOrderStatus = 'pending' | 'confirmed' | 'skipped';

export interface DcaPlanDTO {
  id: number;
  fundCode: string;
  fundName: string;
  accountId: string;
  amount: string;
  frequency: DcaFrequency;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  startDate: string;
  endDate: string | null;
  enabled: boolean;
  note: string | null;
  nextDueDate: string | null;
  pendingCount: number;
  createdAt: string;
}

export interface DcaOrderDTO {
  id: number;
  planId: number;
  fundCode: string;
  fundName: string;
  accountId: string;
  periodKey: string;
  dueDate: string;
  amount: string;
  status: DcaOrderStatus;
  transactionId: number | null;
  confirmedAt: string | null;
}

export interface DcaGenerateResultDTO {
  generated: number;
  orders: DcaOrderDTO[];
}

/* ---------- 盯守日报 ---------- */

export interface DigestTriggeredItemDTO {
  id: number;
  alertId: number;
  fundCode: string;
  fundName: string;
  metric: AlertMetric;
  metricLabel: string;
  metricDate: string;
  state: 'entered' | 'exited';
  value: string | null;
  threshold: string;
  direction: AlertDirection;
  triggeredAt: string;
}

export interface DigestNearItemDTO {
  alertId: number;
  fundCode: string;
  fundName: string;
  metric: AlertMetric;
  metricLabel: string;
  direction: AlertDirection;
  threshold: string;
  currentValue: string;
  /** 当前值到阈值还差多少（同指标单位） */
  distance: string;
  /** 距离相对阈值绝对值的百分比，越小越接近触发 */
  distancePct: string;
  metricDate: string;
}

export interface DigestFundMoveDTO {
  fundCode: string;
  fundName: string;
  startNav: string;
  endNav: string;
  changePct: string;
  /** 按当前持有份额折算的价格损益（元） */
  amount: string;
}

export interface DigestDTO {
  asOfDate: string | null;
  window: { days: number; from: string | null; to: string | null };
  triggeredCount: number;
  exitedCount: number;
  triggered: DigestTriggeredItemDTO[];
  portfolio: {
    value: string;
    valueChange: string | null;
    /** 收益实际起算日（净值序列不足窗口时早于窗口起点） */
    measuredFrom: string | null;
    returnPct: string | null;
    benchmarkPct: string | null;
    excessPct: string | null;
    topMovers: DigestFundMoveDTO[];
  };
  near: DigestNearItemDTO[];
  enabledAlertCount: number;
  dataFreshness: { fundNavAsOf: string | null; lastSyncAt: string | null };
}
