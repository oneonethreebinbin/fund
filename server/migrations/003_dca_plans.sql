-- 003_dca_plans.sql —— 定投计划（只记账、只提醒，不代替用户下单）
-- dca_plans: 用户设定的定投规则（频率 / 金额 / 账户）
-- dca_orders: 到点后生成的「待确认期次」，用户确认份额后才写入 transactions

CREATE TABLE dca_plans (
  id            BIGSERIAL     PRIMARY KEY,
  user_id       BIGINT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  account_id    VARCHAR(32)   NOT NULL DEFAULT 'default',
  amount        NUMERIC(20,4) NOT NULL CHECK (amount > 0),
  frequency     VARCHAR(8)    NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
  day_of_week   SMALLINT      CHECK (day_of_week BETWEEN 1 AND 7),
  day_of_month  SMALLINT      CHECK (day_of_month BETWEEN 1 AND 28),
  start_date    DATE          NOT NULL,
  end_date      DATE,
  enabled       BOOLEAN       NOT NULL DEFAULT true,
  note          VARCHAR(64),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK ((frequency = 'weekly' AND day_of_week IS NOT NULL) OR (frequency = 'monthly' AND day_of_month IS NOT NULL))
);
CREATE INDEX idx_dca_plans_user ON dca_plans (user_id, enabled);

CREATE TRIGGER dca_plans_set_updated_at
BEFORE UPDATE ON dca_plans FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE dca_orders (
  id             BIGSERIAL     PRIMARY KEY,
  plan_id        BIGINT        NOT NULL REFERENCES dca_plans(id) ON DELETE CASCADE,
  user_id        BIGINT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_key     VARCHAR(16)   NOT NULL,
  due_date       DATE          NOT NULL,
  amount         NUMERIC(20,4) NOT NULL CHECK (amount > 0),
  status         VARCHAR(12)   NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'skipped')),
  transaction_id BIGINT        REFERENCES transactions(id) ON DELETE SET NULL,
  confirmed_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (plan_id, period_key)
);
CREATE INDEX idx_dca_orders_user_status ON dca_orders (user_id, status, due_date DESC);
