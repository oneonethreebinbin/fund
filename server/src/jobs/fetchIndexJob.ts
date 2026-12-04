import { logger } from '../lib/logger.js';
import { fetchIndexHistory, INDEX_CODES } from '../fetcher/eastmoney.js';
import { diffIndexPoints, indexExistingKey } from '../lib/indexDiff.js';
import { runJob } from './runJob.js';
import type { PoolClient } from '../db/pool.js';

/** 指数历史回填起点（与净值历史一致，约 6 年；kline 接口 lmt=3000 可容纳全量） */
const INDEX_HISTORY_START = '2020-01-01';
/** 批量 upsert 每批行数，避免单条 SQL 参数过多 */
const UPSERT_BATCH = 500;

/**
 * 大盘指数日线同步（最优解）：
 * 每只指数拉取自 INDEX_HISTORY_START 起的完整日线，与库内已有数据做 diff，
 * 只批量 upsert「缺失日期或收盘价发生变化」的行。
 * 好处：每日只写差异（新增/修正），同时天然补齐历史空洞，无需单独的补洞任务；
 * 幂等、自愈，且不依赖任何 watermark 或交易日历。
 */
export async function fetchIndexJob(): Promise<{ updated: number; skipped: number; failed: string[] }> {
  return runJob('fetch-index', async (client: PoolClient) => {
    let updated = 0;
    let skipped = 0;
    const failed: string[] = [];

    for (const code of INDEX_CODES) {
      try {
        const { points } = await fetchIndexHistory(code, INDEX_HISTORY_START);

        const existingRes = await client.query<{ d: string; c: string; a: string | null; t: string | null; amp: string | null }>(
          `SELECT trade_date::text AS d, close::text AS c, amount::text AS a, turnover_rate::text AS t, amplitude::text AS amp FROM index_quotes WHERE index_code = $1`,
          [code]
        );
        const existing = new Map(existingRes.rows.map((r) => [r.d, indexExistingKey({ close: r.c, amount: r.a, turnoverRate: r.t, amplitude: r.amp })]));
        const toUpsert = diffIndexPoints(points, existing);
        skipped += points.length - toUpsert.length;

        for (let i = 0; i < toUpsert.length; i += UPSERT_BATCH) {
          const chunk = toUpsert.slice(i, i + UPSERT_BATCH);
          const values: unknown[] = [];
          const rows: string[] = [];
          chunk.forEach((p, idx) => {
            const b = idx * 8;
            rows.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8})`);
            // close/amount/turnover/amplitude 按 NUMERIC 口径取小数，与 diff 口径一致，避免每日无谓重写
            values.push(
              p.indexCode,
              p.indexName,
              p.tradeDate,
              Number(p.close.toFixed(4)),
              p.changePct,
              p.amount === null ? null : Number(p.amount.toFixed(2)),
              p.turnoverRate === null ? null : Number(p.turnoverRate.toFixed(4)),
              p.amplitude === null ? null : Number(p.amplitude.toFixed(4))
            );
          });
          await client.query(
            `INSERT INTO index_quotes (index_code, index_name, trade_date, close, change_pct, amount, turnover_rate, amplitude)
             VALUES ${rows.join(', ')}
             ON CONFLICT (index_code, trade_date) DO UPDATE
               SET index_name = EXCLUDED.index_name,
                   close = EXCLUDED.close,
                   change_pct = COALESCE(EXCLUDED.change_pct, index_quotes.change_pct),
                   amount = COALESCE(EXCLUDED.amount, index_quotes.amount),
                   turnover_rate = COALESCE(EXCLUDED.turnover_rate, index_quotes.turnover_rate),
                   amplitude = COALESCE(EXCLUDED.amplitude, index_quotes.amplitude)`,
            values
          );
          updated += chunk.length;
        }
      } catch (err) {
        failed.push(code);
        logger.warn({ err, index: code }, '指数行情抓取失败');
      }
    }

    return { result: { updated, skipped, failed }, watermark: { lastFetchAt: new Date().toISOString() } };
  }).then((r) => r.result ?? { updated: 0, skipped: 0, failed: [] });
}
