import { pool } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { fetchFundHoldingsHistory, fetchFundNav } from '../fetcher/eastmoney.js';
import type { HoldingsSnapshot, NavFetchResult } from '../fetcher/eastmoney.js';
import { isTradingDate, runJob } from './runJob.js';
import type { PoolClient } from '../db/pool.js';

/** pool 与事务内 PoolClient 共用的最小查询接口 */
export interface Db {
  query(text: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
}

/** 批量 upsert 的每批行数：一次往返写 500 行，避免首次回填 1300 行 1300 次往返 */
const NAV_UPSERT_BATCH = 500;
const HOLDINGS_UPSERT_BATCH = 200;

/**
 * 净值按 (fund_code, nav_date) 幂等入库：仅当数据日期不倒退时更新，返回实际写入行数。
 * 用多行 UNNEST 批量写；ON CONFLICT 的 WHERE 过滤掉的「更旧数据」不计入 rowCount，
 * 与逐行插入时的口径一致。
 */
export async function saveNavRows(db: Db, code: string, result: NavFetchResult): Promise<number> {
  let updated = 0;
  for (let i = 0; i < result.nav.length; i += NAV_UPSERT_BATCH) {
    const chunk = result.nav.slice(i, i + NAV_UPSERT_BATCH);
    const res = await db.query(
      `INSERT INTO fund_nav (fund_code, nav_date, unit_nav, accum_nav, daily_return, source, source_updated_at, fetched_at, parser_version)
       SELECT $1::varchar, c.nav_date, c.unit_nav, c.accum_nav, c.daily_return, $2::varchar, $3::timestamptz, now(), $4::varchar
       FROM UNNEST($5::date[], $6::numeric[], $7::numeric[], $8::numeric[])
              AS c(nav_date, unit_nav, accum_nav, daily_return)
       ON CONFLICT (fund_code, nav_date) DO UPDATE
         SET unit_nav = EXCLUDED.unit_nav,
             accum_nav = COALESCE(EXCLUDED.accum_nav, fund_nav.accum_nav),
             daily_return = COALESCE(EXCLUDED.daily_return, fund_nav.daily_return),
             source = EXCLUDED.source,
             source_updated_at = EXCLUDED.source_updated_at,
             fetched_at = now(),
             parser_version = EXCLUDED.parser_version
       WHERE fund_nav.source_updated_at IS NULL OR EXCLUDED.source_updated_at >= fund_nav.source_updated_at`,
      [
        code,
        result.source,
        result.sourceDate,
        result.parserVersion,
        chunk.map((p) => p.navDate),
        chunk.map((p) => p.unitNav),
        chunk.map((p) => p.accumNav),
        chunk.map((p) => p.dailyReturn),
      ]
    );
    if (res.rowCount) updated += res.rowCount;
  }
  return updated;
}

/** 重仓股按报告期保留快照，不覆盖旧季报，返回写入条数 */
export async function saveHoldingsSnapshot(db: Db, snapshot: HoldingsSnapshot): Promise<number> {
  let saved = 0;
  for (let i = 0; i < snapshot.items.length; i += HOLDINGS_UPSERT_BATCH) {
    const chunk = snapshot.items.slice(i, i + HOLDINGS_UPSERT_BATCH);
    const res = await db.query(
      `INSERT INTO fund_stock_holdings (fund_code, stock_code, stock_name, industry, weight, report_date)
       SELECT $1::varchar, c.stock_code, c.stock_name, c.industry, c.weight, $2::date
       FROM UNNEST($3::text[], $4::text[], $5::text[], $6::numeric[])
              AS c(stock_code, stock_name, industry, weight)
       ON CONFLICT (fund_code, report_date, stock_code) DO UPDATE
         SET stock_name = EXCLUDED.stock_name,
             industry = COALESCE(EXCLUDED.industry, fund_stock_holdings.industry),
             weight = EXCLUDED.weight`,
      [
        snapshot.fundCode,
        snapshot.reportDate,
        chunk.map((h) => h.stockCode),
        chunk.map((h) => h.stockName),
        chunk.map((h) => h.industry),
        chunk.map((h) => h.weight),
      ]
    );
    if (res.rowCount) saved += res.rowCount;
  }
  return saved;
}

/** 多期重仓股批量入库：逐期调用单期保存，返回合计写入条数 */
export async function saveHoldingsSnapshots(db: Db, snapshots: HoldingsSnapshot[]): Promise<number> {
  let saved = 0;
  for (const s of snapshots) saved += await saveHoldingsSnapshot(db, s);
  return saved;
}

/** 单个 PoolClient 上的查询由 pg 内部队列串行化，小并发只用于上游网络请求的重叠等待 */
const NAV_FETCH_CONCURRENCY = 4;

/**
 * 收盘后抓净值与重仓股：
 * 净值按 (fund_code, nav_date) 幂等入库（仅当数据日期不倒退）；
 * 重仓股按报告期保留快照，不覆盖旧季报，一次带出最近几期；
 * 记录来源与解析版本，便于复核。
 * 基金间以小并发池抓取，避免逐只串行拖长收盘窗口。
 */
export async function fetchNavJob(): Promise<{ updated: number; skipped: number; failed: string[] }> {
  return runJob('fetch-nav', async (client: PoolClient) => {
    const funds = await client.query<{ code: string }>('SELECT code FROM funds WHERE archived_at IS NULL');
    const codes = funds.rows.map((r) => r.code);
    let updated = 0;
    let skipped = 0;
    const failed: string[] = [];

    const queue = [...codes];
    async function worker(): Promise<void> {
      while (queue.length) {
        const code = queue.shift()!;
        try {
          const result = await fetchFundNav(code);
          updated += await saveNavRows(client, code, result);
        } catch (err) {
          failed.push(code);
          logger.warn({ err, fund: code }, '净值抓取失败，保留水位线不动');
          continue;
        }

        try {
          const snapshots = await fetchFundHoldingsHistory(code);
          if (!snapshots.length) {
            logger.warn({ fund: code }, '重仓股响应为空，本次不写入');
            continue;
          }
          await saveHoldingsSnapshots(client, snapshots);
        } catch (err) {
          logger.warn({ err, fund: code }, '重仓股抓取失败，保留旧快照');
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(NAV_FETCH_CONCURRENCY, codes.length) }, () => worker())
    );
    return { result: { updated, skipped, failed }, watermark: { lastFetchAt: new Date().toISOString() } };
  }).then((r) => r.result ?? { updated: 0, skipped: 0, failed: [] });
}

export function assertTradingDay(now = new Date()): boolean {
  return isTradingDate(now);
}
