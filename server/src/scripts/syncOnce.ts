import { pool } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { fetchNavJob } from '../jobs/fetchNavJob.js';
import { fetchIndexJob } from '../jobs/fetchIndexJob.js';
import { fetchIntradayJob } from '../jobs/fetchIntradayJob.js';
import { checkAlertJob } from '../jobs/checkAlertJob.js';

/** 一次性同步：净值 + 重仓股 + 指数 + 盘中估算 + 提醒检查。用于首次回填或手动补抓。 */
async function main() {
  const nav = await fetchNavJob();
  const index = await fetchIndexJob();
  const intraday = await fetchIntradayJob();
  const alerts = await checkAlertJob();
  logger.info({ nav, index, intraday, alerts }, '一次性同步完成');
  await pool.end();
}

main().catch(async (err) => {
  logger.error({ err }, '一次性同步失败');
  await pool.end();
  process.exit(1);
});
