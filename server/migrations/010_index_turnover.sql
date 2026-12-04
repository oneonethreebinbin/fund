-- 指数日线补换手率（%）：东财 K 线 f61，按流通股本口径由上游直接给出
-- 历史数据由 fetch-index 任务按 diff 自愈回填
ALTER TABLE index_quotes ADD COLUMN IF NOT EXISTS turnover_rate NUMERIC(8,4);
