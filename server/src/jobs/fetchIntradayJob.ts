import { logger } from '../lib/logger.js';
import { fetchIndexQuotes, fetchStockQuotes } from '../fetcher/tencent.js';
import type { LiveQuote } from '../fetcher/tencent.js';
import { runJob, shanghaiClock } from './runJob.js';
import type { PoolClient } from '../db/pool.js';

interface HoldingRow {
  fund_code: string;
  stock_code: string;
  weight: string;
}

/**
 * 盘中行情任务（交易时段每分钟）：
 * 1) 抓四大指数最新点位，写入当日 index_quotes（覆盖当天收盘前的原值）；
 * 2) 抓最新报告期前十大重仓股的实时涨跌，按权重估算基金当日涨跌，
 *    结果写入 fund_intraday_estimates（官方净值披露前的近似值，非净值）；
 * 3) 同一分钟快照追加到 intraday_points（基金估算 + 指数涨跌各一行），
 *    供组合分时图回放全天曲线；并清理 2 天前的旧点。
 * 任务本身不判断交易时段，由调度器在盘中触发；手动同步可随时执行。
 */
export async function fetchIntradayJob(): Promise<{ indices: number; estimated: number; quotes: number; failed: string[] }> {
  return runJob('fetch-intraday', async (client: PoolClient) => {
    const failed: string[] = [];
    let indices = 0;
    let quotes = 0;
    // 本轮分钟点统一时间戳：runJob 里每条 INSERT 是独立事务，now() 各取各值，
    // 会把同一分钟的基金/指数点拆到不同毫秒上，分时图按时间戳对齐就会错位
    const pointTs = new Date();

    // 1) 指数最新点位
    try {
      const live = await fetchIndexQuotes();
      const tradeDate = shanghaiClock().date;
      for (const q of live) {
        const res = await client.query(
          `INSERT INTO index_quotes (index_code, index_name, trade_date, close, change_pct)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (index_code, trade_date) DO UPDATE
             SET index_name = EXCLUDED.index_name,
                 close = EXCLUDED.close,
                 change_pct = EXCLUDED.change_pct`,
          [q.code, q.name, tradeDate, q.price, q.changePct]
        );
        if (res.rowCount) indices += 1;
      }
      // 同一轮共用 pointTs，基金点与指数点精确对齐
      for (const q of live) {
        await client.query(
          `INSERT INTO intraday_points (entity_type, entity_code, point_time, change_pct)
           VALUES ('index', $1, $2, $3)
           ON CONFLICT (entity_type, entity_code, point_time) DO UPDATE
             SET change_pct = EXCLUDED.change_pct`,
          [q.code, pointTs, q.changePct.toFixed(4)]
        );
      }
    } catch (err) {
      logger.warn({ err }, '盘中指数行情抓取失败');
      failed.push('index');
    }

    // 2) 最新报告期重仓股实时行情 → 估算基金当日涨跌
    const holdings = await client.query<HoldingRow>(
      `SELECT h.fund_code, h.stock_code, h.weight::text
       FROM fund_stock_holdings h
       WHERE (h.fund_code, h.report_date) IN (
         SELECT fund_code, MAX(report_date) FROM fund_stock_holdings GROUP BY fund_code
       )`
    );

    const codes = [...new Set(holdings.rows.map((h) => h.stock_code))];
    let quoteMap = new Map<string, LiveQuote>();
    if (codes.length) {
      try {
        quoteMap = await fetchStockQuotes(codes);
        quotes = quoteMap.size;
      } catch (err) {
        logger.warn({ err }, '重仓股实时行情抓取失败');
        failed.push('stocks');
      }
    }

    let estimated = 0;
    if (quoteMap.size) {
      const byFund = new Map<string, HoldingRow[]>();
      for (const h of holdings.rows) {
        const list = byFund.get(h.fund_code) ?? [];
        list.push(h);
        byFund.set(h.fund_code, list);
      }
      for (const [fundCode, rows] of byFund) {
        let weighted = 0;
        let coverage = 0;
        for (const h of rows) {
          const q = quoteMap.get(h.stock_code);
          const weight = Number(h.weight);
          if (!q || !Number.isFinite(weight)) continue;
          weighted += weight * q.changePct;
          coverage += weight;
        }
        if (coverage <= 0) continue;
        await client.query(
          `INSERT INTO fund_intraday_estimates (fund_code, as_of, est_change_pct, coverage_pct, source)
           VALUES ($1, now(), $2, $3, 'eastmoney:realtime')
           ON CONFLICT (fund_code) DO UPDATE
             SET as_of = now(),
                 est_change_pct = EXCLUDED.est_change_pct,
                 coverage_pct = EXCLUDED.coverage_pct,
                 source = EXCLUDED.source,
                 updated_at = now()`,
          [fundCode, (weighted / 100).toFixed(4), coverage.toFixed(2)]
        );
        // 分钟点追加：主键含 point_time，同一分钟重复跑只覆盖值
        await client.query(
          `INSERT INTO intraday_points (entity_type, entity_code, point_time, change_pct)
           VALUES ('fund', $1, $2, $3)
           ON CONFLICT (entity_type, entity_code, point_time) DO UPDATE
             SET change_pct = EXCLUDED.change_pct`,
          [fundCode, pointTs, (weighted / 100).toFixed(4)]
        );
        estimated += 1;
      }
    }

    // 只保留最近 2 天：分时图只需当日，留一天余量便于排查
    await client.query(`DELETE FROM intraday_points WHERE point_time < now() - interval '2 days'`);

    return { result: { indices, estimated, quotes, failed }, watermark: { lastFetchAt: new Date().toISOString() } };
  }).then((r) => r.result ?? { indices: 0, estimated: 0, quotes: 0, failed: [] });
}
