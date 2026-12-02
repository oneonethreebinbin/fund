-- 008_intraday_estimates.sql
-- 盘中估算：交易时段按季报前十大重仓股实时涨跌，估算基金当日涨跌（非官方净值）。
--
-- 说明：本文件原编号为 003，与 003_dca_plans.sql 撞号（迁移按文件名全序执行，
-- 当时靠前缀相同、后缀字母序侥幸没出错），这里改为 008 收尾。
-- 建表语句带 IF NOT EXISTS，已被旧文件执行过的库重跑是空操作。
CREATE TABLE IF NOT EXISTS fund_intraday_estimates (
  fund_code       VARCHAR(6)   PRIMARY KEY REFERENCES funds(code) ON DELETE CASCADE,
  as_of           TIMESTAMPTZ  NOT NULL,
  est_change_pct  NUMERIC(10,4),
  coverage_pct    NUMERIC(8,2),
  source          VARCHAR(32)  NOT NULL,
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
