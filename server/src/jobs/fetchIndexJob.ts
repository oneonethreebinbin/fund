import { logger } from '../lib/logger.js';
import { fetchIndexHistory, INDEX_CODES } from '../fetcher/eastmoney.js';
import { runJob } from './runJob.js';
import type { PoolClient } from '../db/pool.js';

/**
 * 大盘指数日线同步：逐指数拉取近 6 年收盘价，按 (index_code, trade_date) 幂等入库。
 * 单只指数失败不影响其他指数，失败清单写入任务结果。
 */
export async function fetchIndexJob(): Promise<{ updated: number; failed: string[] }> {
  return runJob('fetch-index', async (client: PoolClient) => {
    let updated = 0;
    const failed: string[] = [];

    for (const code of INDEX_CODES) {
      try {
        const { points } = await fetchIndexHistory(code);
        for (const p of points) {
          const res = await client.query(
            `INSERT INTO index_quotes (index_code, index_name, trade_date, close, change_pct)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (index_code, trade_date) DO UPDATE
               SET index_name = EXCLUDED.index_name,
                   close = EXCLUDED.close,
                   change_pct = COALESCE(EXCLUDED.change_pct, index_quotes.change_pct)`,
            [p.indexCode, p.indexName, p.tradeDate, p.close, p.changePct]
          );
          if (res.rowCount) updated += 1;
        }
      } catch (err) {
        failed.push(code);
        logger.warn({ err, index: code }, '指数行情抓取失败');
      }
    }

    return { result: { updated, failed }, watermark: { lastFetchAt: new Date().toISOString() } };
  }).then((r) => r.result ?? { updated: 0, failed: [] });
}
