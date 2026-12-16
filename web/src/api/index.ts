import { request, getToken, apiUrl } from './http';
import type {
  AddFundResultDTO, AlertDTO, AlertEventDTO, AnalyticsDTO, AuthResponseDTO, BenchmarkSeriesDTO, ConcentrationDTO, DashboardDTO,
  DcaGenerateResultDTO, DcaOrderDTO, DcaPlanDTO, DigestDTO,
  FundDTO, FundEstimateDTO, FundHoldingsDTO, FundHoldingsHistoryDTO, FundProfileDTO, FundSearchResultDTO, HoldingsSummaryDTO, HotFundListDTO, MarketSentimentDTO, MarketValuationDTO, NavHistoryDTO, PortfolioAnalyticsDTO, PortfolioIntradaySeriesDTO, PublicUserDTO, SyncStatusDTO, TransactionDTO,
} from './types';

/** 二进制下载：CSV 导出走原生 fetch，避免 JSON 解析 */
async function downloadCsv(path: string, filename: string): Promise<void> {
  const token = getToken();
  const res = await fetch(apiUrl(path), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error('导出失败');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  // 认证
  register: (body: { username: string; password: string; displayName?: string }) =>
    request<AuthResponseDTO>('/api/auth/register', { method: 'POST', body, silent: true }),
  login: (body: { username: string; password: string }) =>
    request<AuthResponseDTO>('/api/auth/login', { method: 'POST', body, silent: true }),
  me: () => request<PublicUserDTO>('/api/auth/me'),
  changePassword: (body: { oldPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/auth/change-password', { method: 'POST', body }),
  updateProfile: (body: { displayName: string }) =>
    request<{ ok: boolean }>('/api/auth/profile', { method: 'PATCH', body }),

  // 基金
  funds: (type?: string) => request<FundDTO[]>('/api/funds', { query: { type } }),
  lookupFund: (code: string) => request<FundProfileDTO>(`/api/funds/lookup/${code}`),
  addFund: (code: string) =>
    request<AddFundResultDTO>('/api/funds', { method: 'POST', body: { code }, timeout: 60000 }),
  hotFunds: (query: { ft?: string; sort?: string; page?: number; pageSize?: number }) =>
    request<HotFundListDTO>('/api/discovery/hot', { query }),
  searchFunds: (query: { key?: string; type?: string; page?: number; pageSize?: number }) =>
    request<FundSearchResultDTO>('/api/discovery/search', { query }),
  nav: (code: string, start?: string, end?: string, limit?: number) =>
    request<NavHistoryDTO>(`/api/funds/${code}/nav`, { query: { start, end, limit } }),
  analytics: (code: string, period: string) =>
    request<AnalyticsDTO>(`/api/funds/${code}/analytics`, { query: { period } }),
  fundHoldings: (code: string) => request<FundHoldingsDTO>(`/api/funds/${code}/holdings`),
  fundHoldingsHistory: (code: string) => request<FundHoldingsHistoryDTO>(`/api/funds/${code}/holdings-history`),
  fundEstimate: (code: string) => request<FundEstimateDTO>(`/api/funds/${code}/estimate`),
  benchmarkSeries: (code: string, period: string) =>
    request<BenchmarkSeriesDTO>(`/api/funds/${code}/benchmark-series`, { query: { period } }),

  // 交易与持仓
  createTransaction: (body: {
    fundCode: string; type: string; shares: number; amount: number; fee: number;
    tradeDate: string; afterCutoff?: boolean; settleDate?: string; accountId?: string; note?: string;
  }) => request<{ id: number }>('/api/transactions', { method: 'POST', body }),
  updateTransaction: (id: number, body: {
    fundCode: string; type: string; shares: number; amount: number; fee: number;
    tradeDate: string; afterCutoff?: boolean; settleDate?: string; accountId?: string; note?: string;
  }) => request<{ ok: boolean }>(`/api/transactions/${id}`, { method: 'PATCH', body }),
  deleteTransaction: (id: number) => request<{ ok: boolean }>(`/api/transactions/${id}`, { method: 'DELETE' }),
  transactions: (query: { fundCode?: string; accountId?: string; page?: number; pageSize?: number }) =>
    request<{ total: number; items: TransactionDTO[] }>('/api/transactions', { query }),
  accounts: () => request<{ accountId: string; count: string }[]>('/api/transactions/accounts'),
  importTransactions: (items: {
    fundCode: string; type: string; shares: number; amount: number; fee: number;
    tradeDate: string; accountId?: string; note?: string;
  }[]) => request<{ inserted: number; failed: { index: number; message: string }[] }>(
    '/api/transactions/import',
    { method: 'POST', body: { items }, silent: true }
  ),
  exportTransactions: () => downloadCsv('/api/transactions/export', 'fund-transactions.csv'),
  holdingsSummary: (account?: string) => request<HoldingsSummaryDTO>('/api/holdings/summary', { query: { account } }),
  concentration: (account?: string) => request<ConcentrationDTO>('/api/holdings/concentration', { query: { account } }),

  // 提醒
  alerts: () => request<AlertDTO[]>('/api/alerts'),
  createAlert: (body: { fundCode: string; metric: string; direction: string; threshold: number }) =>
    request<{ id: number }>('/api/alerts', { method: 'POST', body }),
  setAlertEnabled: (id: number, enabled: boolean) =>
    request<{ ok: boolean }>(`/api/alerts/${id}`, { method: 'PATCH', body: { enabled } }),
  removeAlert: (id: number) => request<{ ok: boolean }>(`/api/alerts/${id}`, { method: 'DELETE' }),
  alertEvents: (limit?: number) => request<AlertEventDTO[]>('/api/alerts/events', { query: { limit } }),

  // 元数据：交易日历（节假日只在服务端维护一份，前端启动时拉取）
  tradingCalendar: () =>
    request<{ holidays: string[]; coveredYears: string[]; stale: boolean }>('/api/meta/trading-calendar', { silent: true }),

  // 同步与仪表盘
  sync: (target: 'nav' | 'index' | 'intraday' | 'alerts' | 'all' = 'all') =>
    request<{ jobRunId: number | null; status: string; error: string | null }>('/api/sync', { method: 'POST', body: { target } }),
  syncStatus: () => request<SyncStatusDTO>('/api/sync/status'),
  dashboard: () => request<DashboardDTO>('/api/dashboard'),
  intradaySeries: (fundCode?: string) =>
    request<PortfolioIntradaySeriesDTO>('/api/dashboard/intraday-series', { query: { fundCode } }),
  analysisOverview: () => request<PortfolioAnalyticsDTO>('/api/analysis/overview'),

  // 行情（SSE 短时效 ticket）
  streamTicket: () => request<{ ticket: string }>('/api/market/stream-ticket', { method: 'POST' }),
  marketSentiment: () => request<MarketSentimentDTO>('/api/market/sentiment'),
  marketValuation: () => request<MarketValuationDTO>('/api/market/valuation', { silent: true }),

  // 定投计划
  dcaPlans: () => request<DcaPlanDTO[]>('/api/dca/plans'),
  createDcaPlan: (body: {
    fundCode: string; amount: number; frequency: 'weekly' | 'monthly';
    dayOfWeek?: number; dayOfMonth?: number; accountId?: string;
    startDate: string; endDate?: string; note?: string;
  }) => request<DcaPlanDTO>('/api/dca/plans', { method: 'POST', body }),
  setDcaPlanEnabled: (id: number, enabled: boolean) =>
    request<{ ok: boolean }>(`/api/dca/plans/${id}`, { method: 'PATCH', body: { enabled } }),
  removeDcaPlan: (id: number) => request<{ ok: boolean }>(`/api/dca/plans/${id}`, { method: 'DELETE' }),
  generateDca: () => request<DcaGenerateResultDTO>('/api/dca/generate', { method: 'POST' }),
  dcaOrders: (query: { status?: 'pending' | 'confirmed' | 'skipped' | 'all'; limit?: number }) =>
    request<DcaOrderDTO[]>('/api/dca/orders', { query }),
  confirmDcaOrder: (id: number, body: { shares: number; fee?: number; tradeDate?: string; afterCutoff?: boolean; note?: string }) =>
    request<{ ok: boolean; transactionId: number }>(`/api/dca/orders/${id}/confirm`, { method: 'POST', body }),
  skipDcaOrder: (id: number) => request<{ ok: boolean }>(`/api/dca/orders/${id}/skip`, { method: 'POST' }),

  // 盯守日报
  digest: (days = 7) => request<DigestDTO>('/api/digest', { query: { days } }),
};
