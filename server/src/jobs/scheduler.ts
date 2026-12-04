import cron from 'node-cron';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { isTradingDate, isTradingSession } from './runJob.js';
import { fetchNavJob, assertTradingDay } from './fetchNavJob.js';
import { fetchIndexJob } from './fetchIndexJob.js';
import { fetchIntradayJob } from './fetchIntradayJob.js';
import { fetchValuationJob } from './fetchValuationJob.js';
import { checkAlertJob } from './checkAlertJob.js';
import { deliverOutboxJob } from './deliverOutboxJob.js';
import { pruneJobRunsJob } from './pruneJobRunsJob.js';

/** Worker 调度：cron 只负责触发；交易日判断、互斥、重试与补偿由数据库保证 */
export function startScheduler() {
  // 盘中行情：交易时段（09:30–11:30、13:00–15:00）每分钟刷新指数与重仓股行情
  cron.schedule(
    '* 9-15 * * 1-5',
    async () => {
      if (!isTradingSession()) return;
      await fetchIntradayJob();
    },
    { timezone: env.TZ }
  );

  // 净值通常在收盘后陆续披露，16:00–23:00 每小时重试一次，幂等入库
  cron.schedule(
    env.NAV_CRON,
    async () => {
      if (!assertTradingDay()) {
        logger.info('非交易日，跳过净值抓取');
        return;
      }
      await fetchNavJob();
      await fetchIndexJob();
      await fetchValuationJob();
      await checkAlertJob();
    },
    { timezone: env.TZ }
  );

  cron.schedule(env.ALERT_CRON, async () => {
    await checkAlertJob();
  }, { timezone: env.TZ });

  cron.schedule(env.OUTBOX_CRON, async () => {
    await deliverOutboxJob();
  }, { timezone: env.TZ });

  // 每日 03:30 维护 job_runs：回收僵尸 running 行 + 按保留期清理历史
  cron.schedule('30 3 * * *', async () => {
    await pruneJobRunsJob();
  }, { timezone: env.TZ });

  logger.info(
    { nav: env.NAV_CRON, alert: env.ALERT_CRON, outbox: env.OUTBOX_CRON, tz: env.TZ },
    'Worker 调度已启动：盘中每分钟、收盘后每小时'
  );
}

export { fetchNavJob, fetchIndexJob, fetchIntradayJob, fetchValuationJob, checkAlertJob, deliverOutboxJob, isTradingDate };
