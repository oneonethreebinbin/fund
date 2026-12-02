import { pool } from './pool.js';
import { logger } from '../lib/logger.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, '..', '..', 'migrations');

/**
 * 轻量迁移执行器：按文件名顺序执行未应用的 .sql 迁移，
 * 并记录到 schema_migrations 表。已应用过的跳过，保证幂等。
 */
export async function runMigrations(): Promise<void> {  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(128) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const applied = await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
    if (applied.rowCount && applied.rowCount > 0) continue;
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      logger.info({ file }, '迁移已应用');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      logger.error({ err, file }, '迁移失败');
      throw err;
    } finally {
      client.release();
    }
  }
  logger.info('迁移检查完成');
}

/**
 * 列出尚未应用的迁移文件名（供 /ready 健康检查）。
 * schema_migrations 不存在时会抛错，由调用方判定为「迁移状态未知」。
 */
export async function listPendingMigrations(): Promise<string[]> {
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await pool.query<{ name: string }>('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));
  return files.filter((f) => !applied.has(f));
}

// 直接执行该脚本时运行迁移
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()!)) {
  runMigrations()
    .then(() => pool.end())
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error({ err }, '迁移执行失败');
      process.exit(1);
    });
}
