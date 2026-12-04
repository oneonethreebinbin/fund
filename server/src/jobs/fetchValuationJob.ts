import { logger } from '../lib/logger.js';
import { fetchCsiIndexPe } from '../fetcher/csindex.js';
import { fetchChina10yYield } from '../fetcher/chinamoney.js';
import { runJob, todayIso } from './runJob.js';
import type { PoolClient } from '../db/pool.js';

/** 历史回填起点：约 2 年，给 ERP 分位计算留足样本 */
const VALUATION_HISTORY_START = '2024-01-01';
/** 增量窗口：从已入库最新日期回看几天，覆盖上游晚披露与修数 */
const REFETCH_WINDOW_DAYS = 14;

/**
 * 股债性价比（FED 模型）每日同步：
 * - 沪深300 市盈率来自中证指数官网（官方每日估值口径）
 * - 10 年期国债到期收益率来自中国货币网（中债国债收益率曲线 CYCC000）
 * - erp = 盈利收益率(100/PE) − 国债收益率（百分点），两源任一缺数当日不入库
 * 全量区间重拉 + upsert，幂等、自愈。
 */
export async function fetchValuationJob(): Promise<{ updated: number; range: { from: string; to: string } }> {
  return runJob('fetch-valuation', async (client: PoolClient) => {
    const maxRes = await client.query<{ d: string | null }>(
      `SELECT MAX(trade_date)::text AS d FROM market_valuation`
    );
    const latest = maxRes.rows[0]?.d ?? null;
    const from = new Date(
      latest
        ? new Date(`${latest}T00:00:00Z`).getTime() - REFETCH_WINDOW_DAYS * 86400000
        : `${VALUATION_HISTORY_START}T00:00:00Z`
    ).toISOString().slice(0, 10);
    const to = todayIso();

    const [pePoints, yieldPoints] = await Promise.all([
      fetchCsiIndexPe('000300', from, to),
      fetchChina10yYield(from, to),
    ]);
    const yieldMap = new Map(yieldPoints.map((p) => [p.tradeDate, p.yieldPct]));

    let updated = 0;
    for (const p of pePoints) {
      const bondYield = yieldMap.get(p.tradeDate);
      if (bondYield === undefined || p.pe <= 0 || bondYield <= 0) continue;
      const erp = (100 / p.pe - bondYield).toFixed(4);
      await client.query(
        `INSERT INTO market_valuation (trade_date, pe, bond_yield, erp)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (trade_date) DO UPDATE
           SET pe = EXCLUDED.pe, bond_yield = EXCLUDED.bond_yield, erp = EXCLUDED.erp`,
        [p.tradeDate, p.pe.toFixed(4), bondYield.toFixed(4), erp]
      );
      updated += 1;
    }

    logger.info({ updated, from, to }, '股债性价比数据同步完成');
    return { result: { updated, range: { from, to } }, watermark: { lastFetchAt: new Date().toISOString() } };
  }).then((r) => r.result ?? { updated: 0, range: { from: VALUATION_HISTORY_START, to: todayIso() } });
}
