import { env } from './config/env.js';
import { createApp } from './app.js';
import { runMigrations } from './db/migrate.js';
import { pool } from './db/pool.js';
import { marketHub } from './market/hub.js';
import { deliverOutboxJob, startScheduler } from './jobs/scheduler.js';
import { logger } from './lib/logger.js';
import { isTradingCalendarStale } from './lib/tradingTime.js';

async function main() {
  await runMigrations();
  if (isTradingCalendarStale()) {
    logger.warn('交易日历即将过期，请补充下一年度的法定节假日（tradingTime.ts 的 HOLIDAYS_BY_YEAR）');
  }
  if (env.EMBED_WORKER) {
    // 单进程部署模式：与 worker.ts 一致，先补偿投递再启动调度器
    await deliverOutboxJob().catch((err) => logger.error({ err }, '启动补偿投递失败'));
    startScheduler();
    logger.info('已启用内嵌调度器（EMBED_WORKER=true），API 与定时任务同进程运行');
  }
  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ port: env.PORT, host: env.HOST, env: env.NODE_ENV }, 'API 服务已启动');
  });

  const shutdown = async () => {
    logger.info('正在优雅停机…');
    marketHub.closeAll(); // SSE 长连接先断开，否则 server.close() 会一直等
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err }, '服务启动失败');
  process.exit(1);
});
