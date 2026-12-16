import { holdingsService } from '../holdings/service.js';
import { alertsService } from '../alerts/service.js';
import { pool } from '../../db/pool.js';
import { shanghaiClock, elapsedTradingMinutes, FULL_TRADING_MINUTES } from '../../lib/tradingTime.js';
import type { DashboardDTO, IndexQuoteDTO, IndexSeriesDTO, IntradayEstimateDTO, PortfolioIntradayDTO, PortfolioIntradaySeriesDTO, IntradayMinutePointDTO } from '../../contracts/index.js';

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

    // 每只指数最近 6 条（当日 + 前 5 日），用于当日快照与量比/换手率计算
    const indexRows = await pool.query<{
      index_code: string;
      index_name: string;
      trade_date: Date;
      close: string;
      change_pct: string | null;
      amount: string | null;
      turnover_rate: string | null;
      amplitude: string | null;
    }>(
      `SELECT index_code, index_name, trade_date, close::text, change_pct::text, amount::text, turnover_rate::text, amplitude::text
       FROM (
         SELECT index_code, index_name, trade_date, close, change_pct, amount, turnover_rate, amplitude,
                ROW_NUMBER() OVER (PARTITION BY index_code ORDER BY trade_date DESC) AS rn
         FROM index_quotes WHERE index_code = ANY($1)
       ) t
       WHERE rn <= 6
       ORDER BY index_code, trade_date DESC`,
      [DASHBOARD_INDEX_CODES]
    );
    const byIndex = new Map<string, typeof indexRows.rows>();
    for (const r of indexRows.rows) {
      const list = byIndex.get(r.index_code) ?? [];
      list.push(r);
      byIndex.set(r.index_code, list);
    }
    const shanghaiDate = shanghaiClock().date;
    const elapsedMin = elapsedTradingMinutes();
    const indices: IndexQuoteDTO[] = [...byIndex.values()].map((rows) => {
      const latest = rows[0]!;
      // 量比 = 今日每分钟均成交额 ÷ 前 5 日每分钟均成交额。
      // 收盘后当日分钟数为 240，退化为「今日成交额 ÷ 前 5 日均额」；盘中按已交易分钟数折算，为真实量比口径。
      let volumeRatio: string | null = null;
      const todayAmount = latest.amount !== null ? Number(latest.amount) : null;
      const prevAmounts = rows.slice(1, 6).map((r) => (r.amount !== null ? Number(r.amount) : null));
      if (
        todayAmount !== null &&
        prevAmounts.length >= 2 &&
        prevAmounts.every((v) => v !== null && v > 0)
      ) {
        const known = prevAmounts as number[];
        const avg = known.reduce((a, b) => a + b, 0) / known.length;
        if (avg > 0) {
          const isToday = new Date(latest.trade_date).toISOString().slice(0, 10) === shanghaiDate;
          const minutes = isToday && elapsedMin > 0 && elapsedMin < FULL_TRADING_MINUTES ? elapsedMin : FULL_TRADING_MINUTES;
          volumeRatio = ((todayAmount / minutes) / (avg / FULL_TRADING_MINUTES)).toFixed(2);
        }
      }
      return {
        indexCode: latest.index_code,
        indexName: latest.index_name,
        tradeDate: new Date(latest.trade_date).toISOString().slice(0, 10),
        close: latest.close,
        changePct: latest.change_pct ?? '0',
        amount: latest.amount,
        turnoverRate: latest.turnover_rate,
        amplitude: latest.amplitude,
        volumeRatio,
      };
    });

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

  /**
   * 组合分时序列（当日分钟级）：从 intraday_points 取今天的基金估算点与沪深300点，
   * 按当前持仓市值加权到组合，与指数点按分钟对齐。
   * 传 fundCode 时只聚合该基金（portfolioPct 即该基金的估算涨跌）。
   */
  async getIntradaySeries(userId: number, fundCode?: string): Promise<PortfolioIntradaySeriesDTO> {
    const summary = await holdingsService.getSummary(userId);
    let positions = summary.positions.filter((p) => Number(p.marketValue) > 0);
    if (fundCode) positions = positions.filter((p) => p.fundCode === fundCode);
    const fundCodes = positions.map((p) => p.fundCode);
    if (!fundCodes.length) return { asOf: null, points: [] };

    // 只取当日： 上海时区的今天零点起的行；基金点限定持仓代码，指数点只取沪深300
    const rows = await pool.query<{
      entity_type: string;
      entity_code: string;
      time_label: string;
      point_time: Date;
      change_pct: string | null;
    }>(
      `SELECT entity_type, entity_code,
              to_char(point_time AT TIME ZONE 'Asia/Shanghai', 'HH24:MI') AS time_label,
              point_time, change_pct::text
       FROM intraday_points
       WHERE point_time >= date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'
         AND ((entity_type = 'fund' AND entity_code = ANY($1)) OR (entity_type = 'index' AND entity_code = '000300'))
       ORDER BY point_time`,
      [fundCodes]
    );

    // 按分钟对齐：以上海时间 HH:mm 为桶，容忍同一分钟内的毫秒级时间戳差异
    // （历史批次中基金/指数点的写入毫秒可能不同，按精确时间戳分组会把一分钟拆成多桶）
    const byTime = new Map<string, { portfolioNum: number; portfolioBase: number; hs300: number | null; pointTime: number }>();
    const posMap = new Map(positions.map((p) => [p.fundCode, Number(p.marketValue)]));
    for (const r of rows.rows) {
      let bucket = byTime.get(r.time_label);
      if (!bucket) {
        bucket = { portfolioNum: 0, portfolioBase: 0, hs300: null, pointTime: new Date(r.point_time).getTime() };
        byTime.set(r.time_label, bucket);
      }
      if (r.entity_type === 'fund') {
        const mv = posMap.get(r.entity_code);
        const pct = r.change_pct !== null ? Number(r.change_pct) : null;
        // 该基金这一分钟没有估算（如重仓股拉取失败）时不计入加权基数，避免拉低整体
        if (mv !== undefined && pct !== null && Number.isFinite(pct)) {
          bucket.portfolioNum += mv * pct;
          bucket.portfolioBase += mv;
        }
      } else if (r.entity_type === 'index' && r.change_pct !== null) {
        bucket.hs300 = Number(r.change_pct);
      }
    }

    const labels = [...byTime.keys()].sort();
    const points: IntradayMinutePointDTO[] = labels.map((label) => {
      const b = byTime.get(label)!;
      return {
        time: label,
        portfolioPct: b.portfolioBase > 0 ? (b.portfolioNum / b.portfolioBase).toFixed(4) : null,
        hs300Pct: b.hs300 !== null ? b.hs300.toFixed(4) : null,
      };
    });
    const lastBucket = labels.length ? byTime.get(labels[labels.length - 1]!) : null;
    return { asOf: lastBucket ? new Date(lastBucket.pointTime).toISOString() : null, points };
  },
};
