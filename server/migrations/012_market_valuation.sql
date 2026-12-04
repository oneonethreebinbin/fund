-- 股债性价比（FED 模型）：沪深300 市盈率（中证指数官网）+ 10 年期国债到期收益率（中国货币网）
-- erp = 盈利收益率(1/PE) − 国债收益率，单位为百分点；两源任一缺数当日不入库
CREATE TABLE IF NOT EXISTS market_valuation (
  trade_date    DATE          PRIMARY KEY,
  pe            NUMERIC(10,4) NOT NULL,
  bond_yield    NUMERIC(8,4)  NOT NULL,
  erp           NUMERIC(8,4)  NOT NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);
