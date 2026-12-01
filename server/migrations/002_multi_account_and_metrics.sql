-- 002_multi_account_and_metrics.sql
-- 1) 提醒指标扩展：偏离均线、近 20 日年化波动率（需重建 CHECK 约束）
-- 2) 流水账户维度索引（account_id 自 001 起已存在，这里补查询索引）
ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_metric_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_metric_check
  CHECK (metric IN ('daily_change', 'drawdown', 'nav', 'ma_deviation', 'volatility20'));

CREATE INDEX IF NOT EXISTS idx_transactions_user_account ON transactions (user_id, account_id);
