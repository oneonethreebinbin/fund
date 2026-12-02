import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { runJob } from './runJob.js';
import type { PoolClient } from '../db/pool.js';

/**
 * job_runs 维护（每日跑一次）：
 *
 * 1) 回收「僵尸 running」：进程被强杀 / 容器被杀时不会走到 runJob 的失败分支，
 *    这些行会永远停在 running，让同步状态页看起来「任务一直在跑」，
 *    也会污染「最近一次成功」的查询。超过锁超时时间仍未结束的一律判失败。
 * 2) 按保留期清理历史行，避免表无限增长（设计文档要求保留期显式配置，不能靠手工清库）。
 */
export async function pruneJobRunsJob(): Promise<{ orphaned: number; deleted: number }> {
  const res = await runJob('prune-job-runs', async (client: PoolClient) => {
    const orphaned = await client.query(
      `UPDATE job_runs
       SET status = 'failed',
           finished_at = now(),
           error = COALESCE(error, '进程中断，任务未正常结束')
       WHERE status = 'running'
         AND started_at < now() - ($1::int * interval '1 second')`,
      [env.JOB_LOCK_TIMEOUT_SECONDS]
    );

    const deleted = await client.query(
      `DELETE FROM job_runs
       WHERE status <> 'running'
         AND started_at < now() - ($1::int * interval '1 day')`,
      [env.JOB_RUN_RETENTION_DAYS]
    );

    if (orphaned.rowCount) {
      logger.warn({ orphaned: orphaned.rowCount }, '已把超时未结束的任务标记为失败');
    }
    return {
      result: { orphaned: orphaned.rowCount ?? 0, deleted: deleted.rowCount ?? 0 },
      watermark: { ranAt: new Date().toISOString() },
    };
  });
  return res.result ?? { orphaned: 0, deleted: 0 };
}
