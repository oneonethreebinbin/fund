-- 指数日线补成交额（元）：用于计算放量倍数 = 今日成交额 / 前 5 个交易日均额
-- 历史数据由 fetch-index 任务按 diff 自愈回填，无需单独补数脚本
ALTER TABLE index_quotes ADD COLUMN IF NOT EXISTS amount NUMERIC(18,2);
