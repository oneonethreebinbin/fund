import { Pool, types, type PoolClient } from 'pg';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * pg 默认把 DATE 解析成「本地零点」，在 UTC+8 下 toISOString() 会退回前一天。
 * 统一解析为 UTC 零点，日期切片（YYYY-MM-DD）与库里存的日历日一致。
 */
types.setTypeParser(1082, (value: string) => new Date(`${value}T00:00:00Z`));

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  // 兜底：慢查询 / 忘释放的事务不长期占用连接
  statement_timeout: 30_000,
  idle_in_transaction_session_timeout: 60_000,
});

pool.on('error', (err) => {
  logger.error({ err }, 'pg pool 意外错误');
});

/** 借用连接执行事务，异常自动回滚 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type { PoolClient };
