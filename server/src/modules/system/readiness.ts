import { pool } from '../../db/pool.js';
import { listPendingMigrations } from '../../db/migrate.js';
import { tradingCalendarCoverage, isTradingCalendarStale } from '../../lib/tradingTime.js';

/**
 * Worker 心跳的过期阈值（天）。
 * 取值宽松：净值任务只在交易日跑，春节 + 周末最长会有一段十天空窗，
 * 阈值压低会让「正常放假」被误判成「worker 挂了」。
 */
const WORKER_STALE_DAYS = 14;

export interface ReadinessBody {
  ok: boolean;
  db: 'up' | 'down';
  migrations: { ok: boolean; pending: string[] | null };
  /** 仅作可观测信息，不影响 200/503：见下方说明 */
  worker: { lastSucceededAt: string | null; stale: boolean; recent: { jobName: string; status: string; startedAt: string }[] };
  tradingCalendar: { coveredYears: string[]; stale: boolean };
}

/**
 * 就绪检查（比 /health 严格）：
 * - 数据库连不上 → 503
 * - 有未应用的迁移 → 503（服务跑在旧 schema 上，查询会出错）
 * - worker 心跳只作为信息返回，不参与 503 判定：把心跳纳入失败条件会让
 *   「长时间没有交易（周末/长假/新装环境）」变成平台侧的健康检查失败，
 *   进而触发自动重启，反而放大故障面。
 */
export async function buildReadiness(): Promise<ReadinessBody> {
  const body: ReadinessBody = {
    ok: false,
    db: 'down',
    migrations: { ok: false, pending: null },
    worker: { lastSucceededAt: null, stale: true, recent: [] },
    tradingCalendar: { coveredYears: tradingCalendarCoverage().years, stale: isTradingCalendarStale() },
  };

  try {
    await pool.query('SELECT 1');
    body.db = 'up';
  } catch {
    return body;
  }

  try {
    const pending = await listPendingMigrations();
    body.migrations = { ok: pending.length === 0, pending };
  } catch {
    // 迁移表读不到（例如首次启动尚未建表）：保持 ok=false 但不谎称「没有待应用迁移」
    body.migrations = { ok: false, pending: null };
  }

  try {
    const { rows } = await pool.query<{ job_name: string; status: string; started_at: Date; finished_at: Date | null }>(
      `SELECT DISTINCT ON (job_name) job_name, status, started_at, finished_at
       FROM job_runs
       WHERE job_name NOT LIKE 'manual-%'
       ORDER BY job_name, started_at DESC`
    );
    const recent = rows.map((r) => ({
      jobName: r.job_name,
      status: r.status,
      startedAt: r.started_at.toISOString(),
    }));
    let lastMs = Number.NEGATIVE_INFINITY;
    let lastSucceededAt: string | null = null;
    for (const r of rows) {
      const ts = (r.finished_at ?? r.started_at).getTime();
      if (r.status === 'succeeded' && ts > lastMs) {
        lastMs = ts;
        lastSucceededAt = (r.finished_at ?? r.started_at).toISOString();
      }
    }
    const stale = lastMs === Number.NEGATIVE_INFINITY || Date.now() - lastMs > WORKER_STALE_DAYS * 86400000;
    body.worker = { lastSucceededAt, stale, recent };
  } catch {
    body.worker = { lastSucceededAt: null, stale: true, recent: [] };
  }

  body.ok = body.db === 'up' && body.migrations.ok;
  return body;
}
