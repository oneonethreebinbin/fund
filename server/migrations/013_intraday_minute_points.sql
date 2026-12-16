-- 013_intraday_minute_points.sql
-- 盘中分钟点：fetch-intraday 每分钟把基金盘中估算与指数涨跌各写一行，
-- 支撑监控大屏的组合分时图（当日分钟级曲线）。只保留最近 2 天，由任务自清理。
--
-- 与 fund_intraday_estimates（每基金仅最新一行）互补：本表是追加历史，
-- 主键 (entity_type, entity_code, point_time) 天然幂等，同一分钟重复写入只更新值。
CREATE TABLE IF NOT EXISTS intraday_points (
  entity_type  VARCHAR(8)   NOT NULL,            -- 'fund' | 'index'
  entity_code  VARCHAR(8)   NOT NULL,            -- 基金代码或指数代码
  point_time   TIMESTAMPTZ  NOT NULL,
  change_pct   NUMERIC(10,4),                    -- 基金=盘中估算涨跌；指数=相对昨收涨跌
  PRIMARY KEY (entity_type, entity_code, point_time)
);

-- 清理按时间扫：单独索引避免清理时全表扫描
CREATE INDEX IF NOT EXISTS idx_intraday_points_time ON intraday_points (point_time);
