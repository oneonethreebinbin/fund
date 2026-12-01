import { pool } from '../db/pool.js';
import { logger } from '../lib/logger.js';

/**
 * 清理演示（种子）行情数据，切换到真实数据前的重置脚本：
 * - fund_nav：删除 source 以 seed: 开头的行
 * - index_quotes：整表清空（指数日线由 fetch-index 任务全量重建）
 * - fund_stock_holdings：整表清空（重仓股由 fetch-nav 任务重新抓取季度快照）
 * - alert_events / notification_outbox：清除基于假数据触发的信号
 * 保留 users / funds / transactions / alerts，避免清掉账号与交易账本。
 */
async function main() {
  const deletedNav = await pool.query(`DELETE FROM fund_nav WHERE source LIKE 'seed:%'`);
  const deletedIndex = await pool.query('DELETE FROM index_quotes');
  const deletedHoldings = await pool.query('DELETE FROM fund_stock_holdings');
  await pool.query('DELETE FROM notification_outbox');
  const deletedEvents = await pool.query('DELETE FROM alert_events');

  logger.info(
    {
      fund_nav: deletedNav.rowCount,
      index_quotes: deletedIndex.rowCount,
      fund_stock_holdings: deletedHoldings.rowCount,
      alert_events: deletedEvents.rowCount,
    },
    '演示行情数据已清理，请运行 npm run sync:once 回填真实数据'
  );
  await pool.end();
}

main().catch(async (err) => {
  logger.error({ err }, '清理演示数据失败');
  await pool.end();
  process.exit(1);
});
