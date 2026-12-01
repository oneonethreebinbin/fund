-- 001_init.sql —— 基础 schema（依据 docs/tech-design.md 第五节；扩展点：users 表、fund_stock_holdings.industry、alerts 关联用户）
CREATE TABLE users (
  id            BIGSERIAL     PRIMARY KEY,
  username      VARCHAR(32)   NOT NULL UNIQUE,
  password_hash VARCHAR(128)  NOT NULL,
  display_name  VARCHAR(32),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE funds (
  code         VARCHAR(6)    PRIMARY KEY,
  name         VARCHAR(64)   NOT NULL,
  type         VARCHAR(16)   NOT NULL CHECK (type IN ('equity', 'hybrid', 'bond', 'index', 'money', 'other')),
  manager      VARCHAR(64),
  company      VARCHAR(64),
  archived_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE fund_nav (
  id            BIGSERIAL     PRIMARY KEY,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  nav_date      DATE          NOT NULL,
  unit_nav      NUMERIC(12,4) NOT NULL,
  accum_nav     NUMERIC(12,4),
  daily_return  NUMERIC(10,4),
  source        VARCHAR(32)    NOT NULL,
  source_updated_at TIMESTAMPTZ,
  fetched_at    TIMESTAMPTZ    NOT NULL DEFAULT now(),
  parser_version VARCHAR(32)   NOT NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (fund_code, nav_date)
);
CREATE INDEX idx_fund_nav_code_date ON fund_nav (fund_code, nav_date DESC);

CREATE TABLE index_quotes (
  id            BIGSERIAL     PRIMARY KEY,
  index_code    VARCHAR(16)   NOT NULL,
  index_name    VARCHAR(32),
  trade_date    DATE          NOT NULL,
  close         NUMERIC(12,4),
  change_pct    NUMERIC(10,4),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (index_code, trade_date)
);

CREATE TABLE transactions (
  id            BIGSERIAL     PRIMARY KEY,
  user_id       BIGINT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  account_id    VARCHAR(32)   NOT NULL DEFAULT 'default',
  type          VARCHAR(20)   NOT NULL CHECK (type IN ('buy', 'sell', 'cash_dividend', 'reinvest_dividend')),
  shares        NUMERIC(20,6) NOT NULL CHECK (shares >= 0),
  amount        NUMERIC(20,4) NOT NULL CHECK (amount >= 0),
  fee           NUMERIC(20,4) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  trade_date    DATE          NOT NULL,
  settle_date   DATE,
  note          VARCHAR(128),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX idx_transactions_user_fund_date ON transactions (user_id, fund_code, trade_date, id);

CREATE TABLE position_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fund_code     VARCHAR(6) NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  account_id    VARCHAR(32) NOT NULL,
  as_of_date    DATE NOT NULL,
  shares        NUMERIC(20,6) NOT NULL,
  cost_basis    NUMERIC(20,4) NOT NULL,
  market_value  NUMERIC(20,4),
  nav_date      DATE,
  UNIQUE (user_id, fund_code, account_id, as_of_date)
);

CREATE TABLE fund_benchmarks (
  fund_code     VARCHAR(6) NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  index_code    VARCHAR(16) NOT NULL,
  effective_from DATE NOT NULL,
  effective_to  DATE,
  PRIMARY KEY (fund_code, index_code, effective_from)
);

-- 扩展点：industry 供行业集中度透视使用（原始表设计未含，集中度需要行业映射）
CREATE TABLE fund_stock_holdings (
  id            BIGSERIAL     PRIMARY KEY,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  stock_code    VARCHAR(10)   NOT NULL,
  stock_name    VARCHAR(32),
  industry      VARCHAR(32),
  weight        NUMERIC(8,4),
  report_date   DATE          NOT NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (fund_code, report_date, stock_code)
);
CREATE INDEX idx_holdings_report ON fund_stock_holdings (fund_code, report_date DESC);

CREATE TABLE alerts (
  id            BIGSERIAL     PRIMARY KEY,
  user_id       BIGINT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  metric        VARCHAR(16)   NOT NULL CHECK (metric IN ('daily_change', 'drawdown', 'nav')),
  direction     VARCHAR(8)    NOT NULL CHECK (direction IN ('above', 'below')),
  threshold     NUMERIC(12,4) NOT NULL CHECK (threshold >= 0),
  rule_version  INTEGER       NOT NULL DEFAULT 1,
  enabled       BOOLEAN       NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX idx_alerts_user ON alerts (user_id, enabled);

CREATE TABLE alert_events (
  id            BIGSERIAL     PRIMARY KEY,
  alert_id      BIGINT        NOT NULL REFERENCES alerts(id) ON DELETE RESTRICT,
  metric_date   DATE          NOT NULL,
  state         VARCHAR(16)   NOT NULL CHECK (state IN ('entered', 'exited')),
  dedupe_key    VARCHAR(128)  NOT NULL UNIQUE,
  payload       JSONB         NOT NULL,
  triggered_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX idx_alert_events_alert ON alert_events (alert_id, triggered_at DESC);

CREATE TABLE notification_outbox (
  id              BIGSERIAL PRIMARY KEY,
  event_id        BIGINT NOT NULL REFERENCES alert_events(id) ON DELETE RESTRICT,
  channel         VARCHAR(32) NOT NULL,
  status          VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error      TEXT,
  sent_at         TIMESTAMPTZ,
  UNIQUE (event_id, channel)
);

CREATE TABLE job_runs (
  id          BIGSERIAL PRIMARY KEY,
  job_name    VARCHAR(64) NOT NULL,
  watermark   JSONB,
  status      VARCHAR(16) NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'skipped')),
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  error       TEXT
);
CREATE INDEX idx_job_runs_name_started ON job_runs (job_name, started_at DESC);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_set_updated_at
BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER funds_set_updated_at
BEFORE UPDATE ON funds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
