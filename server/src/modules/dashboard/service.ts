import { holdingsService } from '../holdings/service.js';
import { alertsService } from '../alerts/service.js';
import { pool } from '../../db/pool.js';
import type { DashboardDTO, IndexQuoteDTO, IndexSeriesDTO, IntradayEstimateDTO, PortfolioIntradayDTO } from '../../contracts/index.js';

const DASHBOARD_INDEX_CODES = ['000001', '000300', '000905', '399006'];
const INDEX_SERIES_POINTS = 60;

export const dashboardService = {
  /** 仪表盘聚合：组合汇总 + 大盘指数（快照 + 60 日序列）+ 行业分布 + 最近信号 + 数据新鲜度 */
  async getDashboard(userId: number): Promise<DashboardDTO> {
    // 先算一次组合汇总，集中度透视复用其结果，避免重复加载流水/净值
    const summary = await holdingsService.getSummary(userId);
    const [industry, events, portfolioSeries] = await Promise.all([
      holdingsService.getConcentration(userId, null, summary),
      alertsService.listEvents(userId, null, 10),
      holdingsService.getPortfolioSeries(userId),
    ]);

    const indexRows = await pool.query(
      `SELECT DISTINCT ON (index_code) index_code, index_name, trade_date, close::text, change_pct::text
       FROM index_quotes WHERE index_code = ANY($1)
       ORDER BY index_code, trade_date DESC`,
      [DASHBOARD_INDEX_CODES]
    );
    const indices: IndexQuoteDTO[] = indexRows.rows.map((r) => ({
      indexCode: r.index_code,
      indexName: r.index_name,
      tradeDate: new Date(r.trade_date).toISOString().slice(0, 10),
      close: r.close,
      changePct: r.change_pct,
    }));

    // 每个指数最近 60 条序列，供迷你走势图；SQL 内截断，避免随历史增长全表返回
    const seriesRows = await pool.query(
      `SELECT index_code, index_name, trade_date, close::text
       FROM (
         SELECT index_code, index_name, trade_date, close::text,
                ROW_NUMBER() OVER (PARTITION BY index_code ORDER BY trade_date DESC) AS rn
         FROM index_quotes WHERE index_code = ANY($1)
       ) t
       WHERE rn <= $2
       ORDER BY index_code, trade_date`,
      [DASHBOARD_INDEX_CODES, INDEX_SERIES_POINTS]
    );
    const seriesMap = new Map<string, IndexSeriesDTO>();
    for (const r of seriesRows.rows) {
      let s = seriesMap.get(r.index_code);
      if (!s) {
        s = {
          indexCode: r.index_code,
          indexName: r.index_name,
          changePct: indices.find((i) => i.indexCode === r.index_code)?.changePct ?? null,
          points: [],
        };
        seriesMap.set(r.index_code, s);
      }
      s.points.push({ date: new Date(r.trade_date).toISOString().slice(0, 10), close: r.close });
    }
    const indexSeries = [...seriesMap.values()].filter((s) => s.points.length >= 2);

    const lastSync = await pool.query(
      `SELECT started_at FROM job_runs WHERE job_name = 'fetch-nav' AND status = 'succeeded'
       ORDER BY started_at DESC LIMIT 1`
    );

    const intraday = await this.computeIntraday(summary.positions);

    return {
      summary,
      portfolioSeries,
      indices,
      indexSeries,
      industry,
      recentEvents: events,
      intraday,
      dataFreshness: {
        fundNavAsOf: summary.asOfDate,
        lastSyncAt: lastSync.rows[0] ? new Date(lastSync.rows[0].started_at).toISOString() : null,
      },
    };
  },

  /** 盘中估算：按季报重仓股实时行情推算，按持仓市值加权到组合 */
  async computeIntraday(positions: { fundCode: string; marketValue: string | null }[]): Promise<PortfolioIntradayDTO> {
    const estimateRows = await pool.query<{
      fund_code: string;
      fund_name: string;
      as_of: Date;
      est_change_pct: string | null;
      coverage_pct: string | null;
    }>(
      `SELECT e.fund_code, f.name AS fund_name, e.as_of, e.est_change_pct::text, e.coverage_pct::text
       FROM fund_intraday_estimates e
       JOIN funds f ON f.code = e.fund_code`
    );
    const funds: IntradayEstimateDTO[] = estimateRows.rows.map((r) => ({
      fundCode: r.fund_code,
      fundName: r.fund_name,
      asOf: new Date(r.as_of).toISOString(),
      estChangePct: r.est_change_pct,
      coveragePct: r.coverage_pct,
    }));
    const estimateMap = new Map(funds.map((f) => [f.fundCode, f]));
    let weighted = 0;
    let weightedBase = 0;
    for (const pos of positions) {
      const est = estimateMap.get(pos.fundCode);
      const mv = Number(pos.marketValue);
      if (!est || est.estChangePct === null || !Number.isFinite(mv) || mv <= 0) continue;
      weighted += mv * Number(est.estChangePct);
      weightedBase += mv;
    }
    const asOfValues = funds.map((f) => f.asOf).filter((v): v is string => v !== null);
    return {
      asOf: asOfValues.length ? asOfValues.reduce((max, v) => (v > max ? v : max), asOfValues[0]!) : null,
      estChangePct: weightedBase > 0 ? (weighted / weightedBase).toFixed(4) : null,
      funds,
    };
  },
};
