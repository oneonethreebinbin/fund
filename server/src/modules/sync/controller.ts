import { Router } from 'express';
import rateLimit from 'express-rate-limit';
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

/** 手动同步限流：整轮抓取会打上游 N 次（每只基金两次），必须防止被循环点击/脚本刷 */
const syncLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // 接口已鉴权，按用户计数比按 IP 更准确（同一个人换网络也不该绕过）
  keyGenerator: (req) => `user:${req.user?.userId ?? 'anon'}`,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: '同步过于频繁，请 10 分钟后再试' } });
  },
});

/**
 * 手动触发抓取/检查：抢占到任务锁后立即返回 202（status='started'），
 * 抓取在后台继续跑。旧实现 await 整轮抓取，基金多时会拖到网关超时（且响应码已经是 202）。
 * 竞争失败返回 status='skipped'；调用方可用 GET /api/sync/status 观察结果。
 */
syncRouter.post(
  '/',
  syncLimiter,
  validate({ body: z.object({ target: z.enum(['nav', 'index', 'intraday', 'alerts', 'all']).default('all') }).optional() }),
  asyncHandler(async (req, res) => {
    const target = (req.body as { target?: 'nav' | 'index' | 'intraday' | 'alerts' | 'all' } | undefined)?.target ?? 'all';
    // 稳定 job_name：同名手动触发由 advisory lock 串行化，避免重复并发执行并堆积 job_runs 脏行
    const jobName = `manual-${target}`;

    type Started = { jobRunId: number | null; status: string; error: string | null };
    const started = new Promise<Started>((resolve) => {
      let settled = false;
      const settle = (v: Started) => {
        if (settled) return;
        settled = true;
        resolve(v);
      };
      void runJob(
        jobName,
        async () => {
          if (target === 'nav' || target === 'all') await fetchNavJob();
          if (target === 'index' || target === 'all') await fetchIndexJob();
          if (target === 'intraday' || target === 'all') await fetchIntradayJob();
          if (target === 'alerts' || target === 'all') await checkAlertJob();
          if (target === 'all') await deliverOutboxJob();
          return { result: { ok: true } };
        },
        // 抢到锁、写入 job_runs 后立刻回包；任务本体继续在后台跑
        { onStarted: (jobRunId) => settle({ jobRunId, status: 'started', error: null }) }
      )
        .then((r) => {
          if (r.status === 'skipped') settle({ jobRunId: null, status: 'skipped', error: null });
          else settle({ jobRunId: r.jobRunId, status: r.status, error: r.error ?? null });
        })
        .catch((err: unknown) => {
          settle({ jobRunId: null, status: 'failed', error: err instanceof Error ? err.message : String(err) });
        });
    });

    res.status(202).json(await started);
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
