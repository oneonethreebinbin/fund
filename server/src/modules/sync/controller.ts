import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { runJob } from '../../jobs/runJob.js';
import { checkAlertJob } from '../../jobs/checkAlertJob.js';
import { deliverOutboxJob } from '../../jobs/deliverOutboxJob.js';
import { fetchNavJob } from '../../jobs/fetchNavJob.js';
import { fetchIndexJob } from '../../jobs/fetchIndexJob.js';
import { fetchIntradayJob } from '../../jobs/fetchIntradayJob.js';
import { pool } from '../../db/pool.js';
import { tradingCalendarCoverage, isTradingCalendarStale } from '../../lib/tradingTime.js';
import type { SyncStatusDTO } from '../../contracts/index.js';

export const syncRouter = Router();
syncRouter.use(requireAuth);

/** 手动触发抓取/检查：异步执行，立即返回 jobRunId（202） */
syncRouter.post(
  '/',
  validate({ body: z.object({ target: z.enum(['nav', 'index', 'intraday', 'alerts', 'all']).default('all') }).optional() }),
  asyncHandler(async (req, res) => {
    const target = req.body?.target ?? 'all';
    // 稳定 job_name：同名手动触发由 advisory lock 串行化，避免重复并发执行并堆积 job_runs 脏行
    const run = await runJob(`manual-${target}`, async () => {
      if (target === 'nav' || target === 'all') await fetchNavJob();
      if (target === 'index' || target === 'all') await fetchIndexJob();
      if (target === 'intraday' || target === 'all') await fetchIntradayJob();
      if (target === 'alerts' || target === 'all') await checkAlertJob();
      if (target === 'all') await deliverOutboxJob();
      return { result: { ok: true } };
    });
    res.status(202).json({ jobRunId: run.jobRunId, status: run.status, error: run.error ?? null });
  })
);

syncRouter.get(
  '/status',
  asyncHandler(async (_req, res) => {
    const runs = await pool.query(
      `SELECT job_name, status, started_at, finished_at, error FROM job_runs
       WHERE job_name NOT LIKE 'manual-%'
       ORDER BY started_at DESC LIMIT 10`
    );
    const navAsOf = await pool.query<{ as_of: string | null }>(
      'SELECT MAX(nav_date)::text AS as_of FROM fund_nav'
    );
    const fundCount = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM funds WHERE archived_at IS NULL'
    );
    const coverage = tradingCalendarCoverage();
    const dto: SyncStatusDTO = {
      lastRuns: runs.rows.map((r) => ({
        jobName: r.job_name,
        status: r.status,
        startedAt: new Date(r.started_at).toISOString(),
        finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
        error: r.error,
      })),
      fundNavAsOf: navAsOf.rows[0]?.as_of ?? null,
      fundCount: Number(fundCount.rows[0]?.count ?? 0),
      tradingCalendar: { coveredYears: coverage.years, stale: isTradingCalendarStale() },
    };
    res.json(dto);
  })
);
