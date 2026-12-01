import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { startScheduler, deliverOutboxJob } from './jobs/scheduler.js';

// 独立 Worker 入口：与 API 分进程，避免互相影响
async function main() {
  await deliverOutboxJob().catch((err) => logger.error({ err }, '启动补偿投递失败'));
  startScheduler();
  const shutdown = async () => {
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err }, 'Worker 启动失败');
  process.exit(1);
});
