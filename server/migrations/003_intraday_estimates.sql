-- 003_intraday_estimates.sql
-- 盘中估算：交易时段按季报前十大重仓股的实时涨跌，估算基金当日涨跌（非官方净值）。
CREATE TABLE IF NOT EXISTS fund_intraday_estimates (
  fund_code       VARCHAR(6)   PRIMARY KEY REFERENCES funds(code) ON DELETE CASCADE,
  as_of           TIMESTAMPTZ  NOT NULL,
  est_change_pct  NUMERIC(10,4),
  coverage_pct    NUMERIC(8,2),
  source          VARCHAR(32)  NOT NULL,
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
