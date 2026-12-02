-- 007_soft_delete_transactions.sql —— 交易流水软删除。
-- 删除仅置 deleted_at，记录保留以便追溯与恢复；所有读取须过滤 deleted_at IS NULL。
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
