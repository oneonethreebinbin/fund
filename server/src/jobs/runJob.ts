import type { PoolClient } from '../db/pool.js';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export { isTradingDate, isTradingSession, shanghaiClock, todayIso, HOLIDAYS } from '../lib/tradingTime.js';

/**
 * 运行带数据库锁与 job_runs 记录的任务：
 * advisory lock 保证同一任务全局只有一个执行者；执行结果写入 job_runs；
 * JOB_LOCK_TIMEOUT_SECONDS 超时判定为失败并释放锁，避免任务卡死锁被永久占用。
 *
 * @param hooks.onStarted 抢到锁并写入 job_runs 后立即回调（携带 jobRunId）。
 *   手动触发的 HTTP 接口据此可以「立刻返回 202」而不必等整轮任务跑完。
 */
export async function runJob<T>(
  jobName: string,
  fn: (client: PoolClient, watermark: Record<string, unknown> | null) => Promise<{ result: T; watermark?: Record<string, unknown> }>,
  hooks?: { onStarted?: (jobRunId: number) => void }
): Promise<{ jobRunId: number | null; status: 'succeeded' | 'failed' | 'skipped'; result?: T; error?: string }> {
  const client = await pool.connect();
  let locked = false;
  let timedOut = false;
  try {
    const lockRes = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(hashtext($1)) AS locked`,
      [jobName]
    );
    if (!lockRes.rows[0]?.locked) {
      return { jobRunId: null, status: 'skipped' };
    }
    locked = true;

    const last = await client.query<{ watermark: Record<string, unknown> | null }>(
      `SELECT watermark FROM job_runs WHERE job_name = $1 AND status = 'succeeded' ORDER BY started_at DESC LIMIT 1`,
      [jobName]
    );
    const run = await client.query<{ id: number }>(
      `INSERT INTO job_runs (job_name, status) VALUES ($1, 'running') RETURNING id`,
      [jobName]
    );
    const jobRunId = run.rows[0]!.id;
    hooks?.onStarted?.(jobRunId);

    let timeoutTimer: NodeJS.Timeout | null = null;
    try {
      const fnPromise = fn(client, last.rows[0]?.watermark ?? null);
      // 超时后 fn 可能仍在后台运行，预先挂 catch 避免其后续 rejection 变成未处理异常
      void fnPromise.catch(() => undefined);
      const { result, watermark } = await Promise.race([
        fnPromise,
        new Promise<never>((_, reject) => {
          timeoutTimer = setTimeout(() => {
            timedOut = true;
            reject(new Error(`任务执行超过 ${env.JOB_LOCK_TIMEOUT_SECONDS}s，判定为失败并释放锁`));
          }, env.JOB_LOCK_TIMEOUT_SECONDS * 1000);
          timeoutTimer.unref();
        }),
      ]);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      await client.query(
        `UPDATE job_runs SET status = 'succeeded', finished_at = now(), watermark = $2 WHERE id = $1`,
        [jobRunId, watermark ? JSON.stringify(watermark) : null]
      );
      return { jobRunId, status: 'succeeded', result };
    } catch (err) {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      const message = err instanceof Error ? err.message : String(err);
      await client.query(
        `UPDATE job_runs SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1`,
        [jobRunId, message]
      );
      logger.error({ err, jobName }, '任务执行失败');
      if (timedOut) {
        // 超时：fn 仍在后台运行，销毁连接使其后续查询立即失败，
        // 避免连接归还池后被下一个请求复用而串数据（advisory lock 随连接关闭自动释放）。
        client.release(true);
      }
      return { jobRunId, status: 'failed', error: message };
    }
  } finally {
    if (locked && !timedOut) {
      await client.query(`SELECT pg_advisory_unlock(hashtext($1))`, [jobName]).catch(() => undefined);
    }
    if (!timedOut) client.release();
  }
}
