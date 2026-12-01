import type { PoolClient } from '../db/pool.js';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export { isTradingDate, isTradingSession, shanghaiClock, todayIso, HOLIDAYS } from '../lib/tradingTime.js';

/**
 * 运行带数据库锁与 job_runs 记录的任务：
 * advisory lock 保证同一任务全局只有一个执行者；执行结果写入 job_runs；
 * JOB_LOCK_TIMEOUT_SECONDS 超时判定为失败并释放锁，避免任务卡死锁被永久占用。
 */
export async function runJob<T>(
  jobName: string,
  fn: (client: PoolClient, watermark: Record<string, unknown> | null) => Promise<{ result: T; watermark?: Record<string, unknown> }>
): Promise<{ jobRunId: number | null; status: 'succeeded' | 'failed' | 'skipped'; result?: T; error?: string }> {
  const client = await pool.connect();
  try {
    const lockRes = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(hashtext($1)) AS locked`,
      [jobName]
    );
    if (!lockRes.rows[0]?.locked) {
      client.release();
      return { jobRunId: null, status: 'skipped' };
    }
    try {
      const last = await client.query<{ watermark: Record<string, unknown> | null }>(
        `SELECT watermark FROM job_runs WHERE job_name = $1 AND status = 'succeeded' ORDER BY started_at DESC LIMIT 1`,
        [jobName]
      );
      const run = await client.query<{ id: number }>(
        `INSERT INTO job_runs (job_name, status) VALUES ($1, 'running') RETURNING id`,
        [jobName]
      );
      const jobRunId = run.rows[0]!.id;
      // 超时兜底：超时后判定失败、释放锁；fn 中未完成的查询会随连接释放而报错，由各任务自身的 catch 记录
      let timeoutTimer: NodeJS.Timeout | null = null;
      try {
        const { result, watermark } = await Promise.race([
          fn(client, last.rows[0]?.watermark ?? null),
          new Promise<never>((_, reject) => {
            timeoutTimer = setTimeout(
              () => reject(new Error(`任务执行超过 ${env.JOB_LOCK_TIMEOUT_SECONDS}s，判定为失败并释放锁`)),
              env.JOB_LOCK_TIMEOUT_SECONDS * 1000
            );
            timeoutTimer.unref();
          }),
        ]);
        clearTimeout(timeoutTimer!);
        await client.query(
          `UPDATE job_runs SET status = 'succeeded', finished_at = now(), watermark = $2 WHERE id = $1`,
          [jobRunId, watermark ? JSON.stringify(watermark) : null]
        );
        return { jobRunId, status: 'succeeded', result };
      } catch (err) {
        if (timeoutTimer) clearTimeout(timeoutTimer);
        const message = err instanceof Error ? err.message : String(err);
        await client.query(`UPDATE job_runs SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1`, [jobRunId, message]);
        logger.error({ err, jobName }, '任务执行失败');
        return { jobRunId, status: 'failed', error: message };
      }
    } finally {
      await client.query(`SELECT pg_advisory_unlock(hashtext($1))`, [jobName]);
    }
  } finally {
    client.release();
  }
}
