# 基金监测系统 · 技术实现文档

> 依据 `README.md`（需求/规划文档）产出的技术实现设计。
> 原则：三层架构、配置集中、类型化错误、结构化日志、可回滚迁移、边界校验，以及数据可追溯、任务可恢复、通知可幂等。

---

## 一、技术选型（Phase 0）

| 层 | 选型 | 版本 | 选择理由 |
|---|---|---|---|
| 运行时 | Node.js | 22 LTS | 内置 fetch、ESM 原生支持 |
| 后端框架 | Express | 5.x | 生态成熟，练手接口开发首选 |
| 语言 | TypeScript | 5.x | 你是前端，TS 无障碍；前后端类型共享 |
| TS 运行时 | tsx | 最新 | 直接运行/热更 .ts，无需编译步骤 |
| 数据库 | PostgreSQL | 16 | 目标技术栈，练表设计 + SQL |
| 数据库驱动 | pg | 8.x | 裸 SQL，透明练 SQL 性能（不用 ORM 抽象掉 SQL） |
| 迁移工具 | node-pg-migrate | 最新 | 可回滚的 schema 迁移 |
| 输入校验 | zod | 3.x | 声明式 schema，同时产出 TS 类型 |
| 日志 | pino + pino-http | 最新 | 结构化 JSON 日志 + 自动请求 ID |
| 任务调度 | node-cron + 独立 Worker | 3.x | cron 只触发；任务状态、互斥、重试和补偿由 PostgreSQL 保证 |
| HTTP 抓取 | 内置 fetch | — | Node 22 原生，零依赖 |
| 前端 | React + Vite | 选定一个主版本 | 避免 React 18/19 双版本表述；以独立 contracts 包共享接口类型 |
| 测试 | vitest + supertest | 最新 | 单测快，supertest 直测 HTTP 端点 |
| 推送 | 企业微信机器人 | — | 个人最易接入；预留 Server酱/邮件抽象 |

> 前端框架可替换为 Vue，后端接口与类型定义不受影响。ORM 有意不用（Prisma/Knex），保留裸 SQL，契合你练 SQL 性能的目标。

---

## 二、架构决策（Phase 1）

| 决策点 | 选择 | 理由 |
|---|---|---|
| 项目结构 | 按功能组织（feature-based） | 每个功能模块自含 controller/service/repository，随规模增长不散架 |
| 分层 | 三层（controller → service → repository） | 控制器只处理 HTTP，服务承载业务，仓储只访问数据 |
| API 风格 | REST + JSON | 需求是标准 CRUD + 查询，REST 最简 |
| 数据库访问 | 仓储层统一用 pg 连接池，禁止在 service 写 SQL | 便于测试与 SQL 集中管理 |
| 错误处理 | 类型化 AppError + 全局中间件 | 客户端拿到规范化错误，绝不泄露堆栈 |
| 实时能力 | 日终净值页按需刷新；盘中能力后置 | 基金净值不是实时数据，避免无意义的高频轮询 |
| 认证 | 默认仅绑定 loopback；写接口使用单用户 token 或反向代理认证 | “自用”不等于可匿名修改；`/api/sync` 尤其不能暴露 |
| 定时任务 | API 与 Worker 分进程；Worker 使用 Postgres advisory lock | 避免多实例/重启时重复执行；任务函数仍可单独调用/测试 |
| 数据来源 | Provider interface + fixture contract test | 公开接口不稳定；保留来源、抓取时间、原始 payload 哈希和解析版本 |
| 数值与时间 | 内部 decimal ratio、`DATE` 表示交易日、`TIMESTAMPTZ` 表示事件时间 | 明确百分比和小数口径，所有调度与交易日逻辑统一 Asia/Shanghai |

---

## 三、项目结构

```
fund-monitor/
├── README.md                      # 需求/规划文档
├── docs/
│   └── tech-design.md             # 本文档
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example               # 占位配置（提交）
│   ├── .env                       # 真实配置（gitignore）
│   ├── migrations/                # node-pg-migrate 迁移文件
│   │   └── 001_init.sql
│   └── src/
│       ├── config/
│       │   └── env.ts             # 环境变量集中校验（zod）
│       ├── app.ts                 # Express 装配（中间件/路由）
│       ├── server.ts              # 启动 + 优雅停机
│       ├── db/
│       │   ├── pool.ts            # pg 连接池
│       │   └── migrate.ts         # 迁移入口
│       ├── lib/
│       │   ├── errors.ts          # 类型化错误体系
│       │   ├── logger.ts          # pino 实例
│       │   └── asyncHandler.ts    # 异步错误包装
│       ├── middleware/
│       │   ├── errorHandler.ts    # 全局错误处理
│       │   ├── requestId.ts       # 请求 ID（或 pino-http 内置）
│       │   ├── validate.ts        # zod 校验中间件
│       │   └── notFound.ts        # 404 处理
│       ├── modules/
│       │   ├── funds/             # 基金：controller/service/repository
│       │   ├── transactions/      # 交易流水与持仓投影：...
│       │   ├── analytics/         # 分析指标：...
│       │   ├── alerts/            # 提醒：...
│       │   └── sync/              # 手动抓取：...
│       ├── jobs/                  # 仅任务定义；由 worker 进程执行
│       │   ├── scheduler.ts       # cron 触发、交易日判断与补偿扫描
│       │   ├── fetchNavJob.ts     # 收盘后抓净值并推进水位线
│       │   ├── checkAlertJob.ts   # 计算告警事件，写 outbox
│       │   └── deliverOutboxJob.ts# 可靠投递与退避重试
│       ├── worker.ts              # 独立 Worker 入口
│       ├── fetcher/               # Provider interface 与数据源适配器
│       │   ├── provider.ts        # 统一领域模型、能力与错误语义
│       │   ├── eastmoney.ts       # 东财实现
│       │   └── types.ts           # 抓取结果类型
│       └── contracts/             # API DTO、枚举与序列化约定
└── web/                           # 前端（P5 实现）
    └── src/
        ├── api/                   # 类型化 fetch 封装
        ├── pages/                 # 仪表盘/持仓/提醒设置
        └── components/
```

---

## 四、基础设施设计

### 4.1 环境变量（`.env.example`）

```bash
# 服务
PORT=3000
NODE_ENV=development
TZ=Asia/Shanghai
# 默认只监听本机；若经反向代理暴露，必须同时设置 API_TOKEN
HOST=127.0.0.1
API_TOKEN=

# 数据库
DATABASE_URL=postgres://postgres:postgres@localhost:5432/fund_monitor

# 日志级别
LOG_LEVEL=info

# 推送（企业微信机器人）
WECOM_WEBHOOK_URL=

# 抓取调度（cron 表达式，默认交易日收盘后）
NAV_CRON=0 16 * * 1-5
ALERT_CRON=*/5 * * * *
OUTBOX_CRON=*/1 * * * *

# 任务与数据质量
JOB_LOCK_TIMEOUT_SECONDS=900
NAV_RECONCILE_LOOKBACK_DAYS=5
UPSTREAM_TIMEOUT_MS=10000
```

启动时用 zod 集中校验：`DATABASE_URL` 必填、格式合法；生产环境的 `API_TOKEN`、`CORS_ORIGIN` 必填；缺失则**快速失败**并打印缺失项，不带着半套配置启动。日志中不得输出 token、webhook URL 或数据库凭据。

### 4.2 类型化错误体系（`lib/errors.ts`）

```ts
export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown
  ) { super(message); }
}

export class NotFoundError extends AppError {
  constructor(resource: string) {
    super(404, 'NOT_FOUND', `${resource} 不存在`);
  }
}

export class ValidationError extends AppError {
  constructor(details: unknown) {
    super(400, 'VALIDATION_ERROR', '参数校验失败', details);
  }
}

export class UpstreamError extends AppError {
  constructor(message: string) {
    super(502, 'UPSTREAM_ERROR', `数据源请求失败: ${message}`);
  }
}
```

全局错误中间件统一出口，响应结构恒为：

```json
{ "error": { "code": "NOT_FOUND", "message": "基金 000001 不存在" } }
```

未捕获异常记 `logger.error` 并返回 `500 / INTERNAL_ERROR`，**绝不返回堆栈**。

### 4.3 结构化日志（`lib/logger.ts`）

- 用 `pino`，输出 JSON；`pino-http` 自动为每个请求生成 `reqId` 并贯穿日志。
- 红线：不记录密码、令牌、隐私数据；请求日志只记 method/path/status/耗时。

### 4.4 数据库迁移与连接池

- 用 `node-pg-migrate`，schema 变更只走迁移（可 `up`/`down` 回滚）。
- 连接池：`max: 10`，`idleTimeoutMillis: 30000`；生产用 `DATABASE_URL` 统一配置。
- 仓储层所有查询走连接池，杜绝 N+1：批量场景用 `WHERE fund_code = ANY($1)` 一次取回。
- 所有会同时写入业务事件和 outbox 的操作使用同一个数据库事务；`NUMERIC` 从 `pg` 取出后在仓储边界显式转为 decimal 字符串或 Decimal 值，禁止隐式 `Number()`。

### 4.5 输入校验（`middleware/validate.ts`）

每个端点用 zod 定义 schema，中间件在边界校验，校验失败返回 400。例：

```ts
const createTransactionSchema = z.object({
  fundCode: z.string().regex(/^\d{6}$/),
  type: z.enum(['buy', 'sell', 'cash_dividend', 'reinvest_dividend']),
  shares: z.number().positive(),
  amount: z.number().nonnegative(),
  fee: z.number().nonnegative().default(0),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  settleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
```

### 4.6 健康检查 / CORS / 安全头

- `GET /health`：进程存活（返回 200）。
- `GET /ready`：检查数据库连接池、必要迁移和 Worker 最近成功心跳（失败 503）。
- CORS：显式来源白名单（`CORS_ORIGIN`），生产禁用 `*`。
- 安全头：`helmet`；优雅停机：捕获 SIGINT/SIGTERM → 关 HTTP → 关连接池。
- 写接口要求 API token；设置请求体、查询时间窗和分页上限，并对 `/api/sync`、上游抓取、通知投递限流。部署在反向代理后时设置可信代理范围，不能直接信任任意 `X-Forwarded-*`。
- 观测指标至少包含：每个数据源的最后成功时间/数据日期、任务状态与积压、outbox 失败数、通知延迟；数据不是“最新”时页面要展示 `asOfDate` 而不是把旧数据当实时数据。
- 对 PostgreSQL 做定期备份，并在上线前演练一次恢复；交易流水、告警事件和任务运行记录的保留期须显式配置，不能依赖手工清库。

---

## 五、数据库建模（完整 SQL）

```sql
-- 001_init.sql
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
  unit_nav      NUMERIC(12,4) NOT NULL,         -- 单位净值
  accum_nav     NUMERIC(12,4),                  -- 累计净值
  daily_return  NUMERIC(10,4),                  -- 日涨跌幅(%)
  source        VARCHAR(32)    NOT NULL,
  source_updated_at TIMESTAMPTZ,
  fetched_at    TIMESTAMPTZ    NOT NULL DEFAULT now(),
  parser_version VARCHAR(32)   NOT NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (fund_code, nav_date)                  -- 防重复入库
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
CREATE INDEX idx_transactions_fund_date ON transactions (fund_code, trade_date, id);

-- 可由 transactions 重建；仅作为查询加速缓存，不是事实来源
CREATE TABLE position_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  fund_code     VARCHAR(6) NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  account_id    VARCHAR(32) NOT NULL,
  as_of_date    DATE NOT NULL,
  shares        NUMERIC(20,6) NOT NULL,
  cost_basis    NUMERIC(20,4) NOT NULL,
  market_value  NUMERIC(20,4),
  nav_date      DATE,
  UNIQUE (fund_code, account_id, as_of_date)
);

CREATE TABLE fund_benchmarks (
  fund_code     VARCHAR(6) NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  index_code    VARCHAR(16) NOT NULL,
  effective_from DATE NOT NULL,
  effective_to  DATE,
  PRIMARY KEY (fund_code, index_code, effective_from)
);

CREATE TABLE fund_stock_holdings (
  id            BIGSERIAL     PRIMARY KEY,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  stock_code    VARCHAR(10)   NOT NULL,
  stock_name    VARCHAR(32),
  weight        NUMERIC(8,4),                   -- 占净值比例(%)
  report_date   DATE          NOT NULL,         -- 季报日期
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (fund_code, report_date, stock_code)
);

CREATE TABLE alerts (
  id            BIGSERIAL     PRIMARY KEY,
  fund_code     VARCHAR(6)    NOT NULL REFERENCES funds(code) ON DELETE RESTRICT,
  metric        VARCHAR(16)   NOT NULL CHECK (metric IN ('daily_change', 'drawdown', 'nav')),
  direction     VARCHAR(8)    NOT NULL CHECK (direction IN ('above', 'below')),
  threshold     NUMERIC(12,4) NOT NULL CHECK (threshold >= 0),
  rule_version  INTEGER       NOT NULL DEFAULT 1,
  enabled       BOOLEAN       NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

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
CREATE TRIGGER funds_set_updated_at
BEFORE UPDATE ON funds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

**要点：**
- 净值/指数用日期维度的唯一键做幂等键，抓取用明确字段的 `INSERT ... ON CONFLICT DO UPDATE`；不得以空/旧响应覆盖已验证数据。
- 重仓股按报告期保存快照，禁止“覆盖式更新”旧报告期。
- 基金基础信息、净值、交易与告警均使用 `ON DELETE RESTRICT`；需要隐藏时增加 `archived_at`，不物理删除历史。
- 金额和比率用 `NUMERIC`，但必须在 TypeScript 边界定义序列化方案，避免 JS 浮点误差。
- `updated_at` 通过 trigger 维护；经理、名称等会变化的维度另建有效期历史表，不能只存当前值。

---

## 六、API 详细设计

统一响应约定：
- 成功：`200` 直接返回数据对象/数组；创建返回 `201`。
- 失败：`{ "error": { "code", "message", "details?" } }`。

### 6.1 基金

| 端点 | 说明 | 请求 | 响应 |
|---|---|---|---|
| `GET /api/funds` | 基金列表 | `?type=` 可选过滤 | `[{ code, name, type, manager, company }]` |
| `GET /api/funds/:code/nav` | 净值历史 | `?start=&end=`，最大时间窗受限 | `{ code, asOfDate, items: [{ navDate, unitNav, accumNav, dailyReturn }] }` |
| `GET /api/funds/:code/analytics` | 分析指标 | `?period=1m\|3m\|1y\|3y` | `{ asOfDate, calculationVersion, sampleCount, returnPct, annualizedPct, maxDrawdownPct, sharpe, currentDrawdownPct }` |

`analytics` 计算口径（服务层）：
- 内部收益率均为 ratio，`r = 期末净值 / 期初净值 − 1`；只有 API 展示层转为百分比。
- `annualizedRatio = (1 + r)^(365 / calendarDays) − 1`；数据不足、非正净值或异常点必须返回不可计算原因，不能伪造 0。
- `maxDrawdown` 遍历同一口径且连续的净值序列，追踪历史最高点，取最大 `(peak − val) / peak`；缺失交易日和净值修订的处理需要被记录。
- `sharpe = mean(dailyExcessReturn) / stddev(dailyExcessReturn) × √252`；固定并返回无风险利率、交易日假设、样本数和 calculationVersion。
- 超额收益须由 `fund_benchmarks` 的有效期关系确定，不能默认所有基金均以沪深 300 为基准。

### 6.2 持仓

| 端点 | 说明 | 请求 | 响应 |
|---|---|---|---|
| `POST /api/transactions` | 录入交易流水 | `{ fundCode, type, shares, amount, fee, tradeDate, settleDate? }` | `201 { id }` |
| `GET /api/holdings/summary` | 组合收益汇总 | — | `{ totalCost, totalValue, totalReturn, totalReturnPct, perFund: [...] }` |
| `GET /api/holdings/concentration` | 集中度透视 | — | `{ byIndustry: [{ name, weight }], topStocks: [...] }` |

`summary` 计算逻辑：按交易流水和结算日重建每只基金份额与成本；以最新已验证净值得市值。返回净值日期、成本法、已实现/未实现收益及不可估值项，不能将旧净值伪装为当日市值。

### 6.3 提醒

| 端点 | 说明 | 请求 | 响应 |
|---|---|---|---|
| `POST /api/alerts` | 建提醒规则 | `{ fundCode, metric, direction, threshold }` | `201 { id }` |
| `GET /api/alerts` | 规则列表 | — | `[{ id, fundCode, metric, direction, threshold, enabled }]` |
| `GET /api/alerts/events` | 触发与投递记录 | `?alertId=&cursor=` | `[{ alertId, metricDate, state, triggeredAt, deliveries }]` |

### 6.4 抓取

| 端点 | 说明 | 请求 | 响应 |
|---|---|---|---|
| `POST /api/sync` | 请求补抓/手动抓取 | `{ target?: 'nav'\|'index'\|'all' }` | `202 { jobRunId }` |

所有列表接口必须支持 cursor pagination、稳定排序及最大 page size。所有金额/净值字段以十进制字符串返回，避免 JSON number 精度和前端浮点误差。

---

## 七、数据抓取模块设计（`fetcher/`）

### 7.1 数据源接口映射

| 数据 | 目标接口（东财/天天基金，需实测校验） | 返回字段 |
|---|---|---|
| 基金净值历史 | `http://fund.eastmoney.com/pingzhongdata/{code}.js`（含 `Data_netWorthTrend`） | 日期、单位净值、日涨跌幅 |
| 基金信息/重仓股 | 同上 `Data_fundSharesPositions` | 重仓股代码/名称/占比 |
| 指数行情 | 东财 push2 行情接口 | 最新价、涨跌幅 |
| 行业板块 | 东财行业板块接口 | 板块涨跌幅 |

### 7.2 数据来源与质量原则

- Provider 只负责「请求 + 校验 + 解析成统一领域类型」，不写库、不碰业务。业务层不可依赖某一家上游的字段或错误文案。
- 每次抓取记录 `source`、`fetchedAt`、上游数据日期、payload hash 与 parser version；仅在校验通过且数据日期不倒退时更新当前净值。
- 请求使用 HTTPS、超时（如 10s）、最多 2 次指数退避重试和可观测的失败分类；上游 4xx、限流、解析失败与超时分别统计。
- 为每个 Provider 保存脱敏 fixture，执行 schema contract test 与异常值测试（日期倒退、净值非正、重复记录、字段缺失）。接口变更时停止推进水位线并告警，而非写入猜测数据。
- “重仓股实时行情推断基金表现”只能标为实验性近似值，必须展示报告期、覆盖率与估算方法；它不能替代收盘净值，也不能驱动默认提醒。

### 7.3 任务调度、交易日与补偿

```ts
// worker.ts：cron 只请求执行，实际 job 由数据库锁与状态控制
cron.schedule(env.NAV_CRON, () => enqueueOrRun('fetch-nav'));
cron.schedule(env.ALERT_CRON, () => enqueueOrRun('check-alerts'));
cron.schedule(env.OUTBOX_CRON, () => enqueueOrRun('deliver-outbox'));
```

- 全部时间使用 `Asia/Shanghai`。cron 的“周一至周五”只作为候选，真正是否交易日以可维护的中国交易日历判断；法定节假日、临时休市和补班均不抓取。
- 净值发布并不保证 16:00 可得。任务按基金/数据日期维护 watermark，在可配置窗口内轮询；次日对最近 N 个交易日对账和补抓，成功后才推进 watermark。
- 每个 job 运行写入 `job_runs`，以 Postgres advisory lock 保证同一任务只有一个执行者。API、Worker 重启或多实例时不得产生并行副作用。
- 可重试错误采用指数退避，达到上限保留失败记录并报警；操作员可通过受保护接口创建新的补偿任务，而不是同步阻塞 HTTP 请求。

---

## 八、提醒推送模块设计

### 8.1 规则模型

`alerts.metric` 三种：`daily_change`（日涨跌）、`drawdown`（从高点回撤）、`nav`（净值水位）。`direction` 为 `above`/`below`。阈值单位必须随 metric 固化：前两者为 ratio，`nav` 为单位净值；API 展示时才格式化为百分比。

### 8.2 检查流程

`runCheckAlert()`：读启用规则 → 取得同一 `asOfDate` 的已验证数据 → 计算指标 → 与上一次状态比较 → 状态从未命中变为命中时，在一个事务内写入 `alert_events` 和 `notification_outbox`。

- 去重键为 `alertId + metricDate + entered + ruleVersion`；这定义的是“阈值穿越”，不是笼统的“当日只推一次”。
- 更新规则的阈值、方向或计算版本时递增 `ruleVersion`；事件 payload 固化指标值、数据日期、来源和 calculationVersion，保证未来可解释。
- Worker 只投递 outbox 中待发项；成功后标记 `sent`，失败保留错误、尝试次数和下一次重试时间。外部 webhook 超时不会回滚已产生的告警事件。

### 8.3 推送抽象

```ts
interface Notifier {
  send(message: string): Promise<void>;
}
// WecomNotifier：POST WECOM_WEBHOOK_URL
// ServerChanNotifier：预留
```

默认实现企业微信机器人（webhook 一条文本消息）。后续换渠道只新增实现，不碰业务。

---

## 九、前端集成方案（P5）

| 项 | 方案 |
|---|---|
| API 客户端 | 基于 `contracts/` 或 OpenAPI 生成的类型化 `fetch` 封装：`baseURL` 走 `VITE_API_BASE`，统一处理 401/超时/离线 |
| 错误映射 | 后端 `error.code` → 中文文案；4xx 不重试，5xx 自动重试（≤3 次），fetch 失败提示「离线」 |
| 页面 | ① 仪表盘（组合总览 + 信号面板）② 持仓管理 ③ 提醒设置 |
| 数据刷新 | 日终净值默认按页加载/手动刷新；仅实验性盘中数据采用有限轮询 |
| 类型共享 | 独立 contracts package 或 OpenAPI；不从后端运行时代码直接 import，避免构建耦合 |
| 时效表达 | 所有金额、净值、指标和信号显示 `asOfDate`、数据来源和计算版本；数据过期明确警示 |

---

## 十、测试与交付（Phase 5）

### 10.1 测试策略

- 单测（vitest）：service 层业务逻辑，**mock 仓储**保持快速（如收益计算、回撤计算）。
- 集成测试：用真实 PostgreSQL（本地容器或事务回滚），测仓储与端点全链路，**不 mock 服务层**。
- 抓取模块：离线 fixture（存好的接口响应 JSON）做单测，不依赖网络。
- 账本测试：覆盖申购、赎回、现金分红、红利再投、手续费、结算日延迟和回滚/修正；用固定样例锁定份额、成本、已实现/未实现收益。
- 任务测试：覆盖非交易日、上游延迟发布、重复执行、并发 Worker、进程重启、补抓与数据日期倒退。
- 通知测试：覆盖首次穿越、持续命中、退出后再次穿越、outbox 重试和“成功响应丢失”的幂等场景。
- 性能与安全测试：验证分页/时间窗上限、token 鉴权、限流，以及日志不会泄露凭据或 webhook。
- 恢复演练：从备份恢复数据库后，验证交易流水、净值、告警事件与待投递通知的完整性，并确认恢复不会造成重复投递。

### 10.2 启动与验证命令

```bash
# 后端
cd server
cp .env.example .env        # 填真实 DATABASE_URL
npm install
npm run migrate up          # 建表
npm run dev                 # tsx 启动

# 冒烟
curl http://localhost:3000/health
curl http://localhost:3000/ready
curl http://localhost:3000/api/funds
```

### 10.3 分阶段交付清单

| 阶段 | 交付物 | 验收 |
|---|---|---|
| P0 | Provider + fixture + 一个验证脚本 | 输出规范化净值、sourceDate、fetchedAt 与 parserVersion；异常响应被拒绝 |
| P1 | 迁移 + Worker + 交易日历 + `fetchNavJob` | 连续两个交易周数据完整；重启、重复执行、补抓均可恢复且不写脏数据 |
| P2 | `transactions` 模块 + 持仓投影 | 申购、赎回、分红、手续费样例的收益与份额由测试锁定 |
| P3 | `analytics` 模块 | 指标携带 `asOfDate`、样本数和 calculationVersion；基准和口径可复算 |
| P4 | 告警状态机 + outbox + 推送 Worker | 模拟 webhook 失败后可重试；同一穿越事件仅投递一次 |
| P5 | `web/` 前端 | 浏览器走通「录入→监测→提醒」 |

### 10.4 上线前最低验收

- 对每个已关注基金，可回答“当前展示的数据来自哪里、对应哪个交易日、何时抓取、按哪版规则计算”。
- 关闭 Worker、制造上游超时或推送失败后恢复服务，系统可自动补抓/重试，且不会重复通知。
- 服务默认不暴露在公网；若使用反向代理，写接口仍需认证，日志与错误响应不含任何密钥。
- 文案始终描述事实（数据、阈值、风险暴露、数据时效），不输出买入、卖出、止损或收益预测指令。

---

## 十一、第二期功能待办（Phase 2 backlog）

> 以下两项**一期明确不做**，在此登记范围、依赖与验收，二期启动时按此实施；一期已按“仅页面展示 / 手动填写”的方式交付，接口与表结构已为其预留扩展点。

### P2-01 盯守日报推送企业微信

**现状（一期）**
- 日报数据已由 `GET /api/digest?days=` 聚合完成：窗口内触发记录、组合区间收益与基准对比、距阈值最近的 3 条提醒。
- 前端 `/digest` 页面展示，**不推送**；`notification_outbox` 目前只承载 `alert_events`（`event_id` 非空且外键指向 `alert_events`），无法直接复用给日报。

**二期范围**
1. 新增日报投递任务 `digestJob`：按 `DIGEST_CRON`（默认每交易日 18:30）生成当日日报正文，复用 `digestService.get` 的聚合结果，避免二次计算。
2. 投递通道复用 `Notifier` 抽象：`WecomNotifier` 发送文本或模板卡片（标题=数据截止日，正文=触发条数 / 区间收益 / 最近 3 条阈值提醒 / 免责声明）。
3. 投递记录：新增 `digest_deliveries` 表（`digest_date`、`channel`、`status`、`attempts`、`next_attempt_at`、`last_error`、`sent_at`，唯一键 `digest_date + channel`），**不改动** `notification_outbox` 的语义；重试与退避逻辑复用 `deliverOutboxJob` 的写法。
4. 幂等：以交易日为幂等键，同一交易日同一渠道只成功一次；进程重启、重复触发不得重复发送。
5. 配置：`WECOM_WEBHOOK_URL` 为空时跳过推送并记 `skipped`，不影响日报页面；日志中不得输出 webhook URL。

**验收**
- 配置 webhook 后，交易日固定时间收到一条日报，正文与 `/digest` 页面同源同值。
- 连续触发或 Worker 重启后仍只成功投递一次；上游失败可按退避重试，`last_error` 可查。
- 未配置 webhook 时任务正常 `skipped`，页面不受影响。

### P2-02 定投确认按费率自动计算手续费

**现状（一期）**
- 确认期次时，金额取计划金额，**手续费由用户手填（默认 0）**，份额需用户按基金公司确认结果填写（打开对话框时用最新净值给出预估值）。
- 无费率数据来源：`funds` 表没有申购费率字段。

**二期范围**
1. 新增 `fund_fee_rules` 表：`fund_code`、`channel`（如 `default` / 第三方平台）、`buy_fee_rate NUMERIC(8,4)`、`min_fee NUMERIC(12,4)`、`discount NUMERIC(6,4)`、`effective_from` / `effective_to`，按 `fund_code + channel + effective_from` 唯一。
2. 确认接口 `POST /api/dca/orders/:id/confirm` 增加“自动测算”能力：按应扣日匹配生效中的费率规则，`手续费 = max(金额 × 费率 × 折扣, 最低手续费)`，回填前端表单；用户仍可覆盖，覆盖时在流水 `note` 中标记“手工费率”。
3. 份额换算统一口径：`确认份额 = (计划金额 − 手续费) / 确认净值`，四舍五入到 2 位；确认净值仍由用户填写或以最新净值预估，不代替基金公司确认结果。
4. 费率缺失或无生效规则时，回退到一期的手填逻辑，不阻断确认。
5. 定投计划表可选增加 `fee_channel`，缺省 `default`；老数据按缺省值兼容。
6. 本期不做：赎回费率、持有期阶梯费率、跨平台比价。

**验收**
- 配置费率规则后，打开确认对话框即带出预估手续费与份额，流水金额、手续费、份额三者自洽。
- 费率规则变更按 `effective_from` 生效，历史期次确认结果不受影响（费率版本随流水备注可追溯）。
- 无费率规则时行为与一期一致，确认流程不失败。

### 排期与依赖

| 项 | 依赖 | 影响面 |
|---|---|---|
| P2-01 | `Notifier` 抽象（已有）、`digestService`（已有）、新增 `digest_deliveries` 迁移 | 新增 job + 迁移 + 配置项，不动既有接口 |
| P2-02 | 新增 `fund_fee_rules` 迁移、`funds` 维度的费率维护入口（二期可先脚本导入） | 改 `dca` 确认链路与确认对话框，保持向后兼容 |

> 两项均不改变“只给信号不给决策、不代客下单”的产品定位：推送只陈述事实，费率只做记账口径。

### 竞品调研补充待办（2026-12-02 登记，P2-03 ~ P2-08）

> 来源：对同类开源项目的功能调研（leek-fund 韭菜盒子、Ghostfolio、Wealthfolio、fund-strategies、funds/mtfund 插件、FundTick、持仓手记等）。其中 **P2-03、P2-04 为可视化模块，是当前项目最缺失的方向，列为二期可视化重点**。所有指标必须基于真实业务数据计算，不引入占位数据；情绪、诊断类功能只陈述事实与数据时效，不输出任何投资建议，页面按项目惯例附免责声明。

#### P2-03 恐贪指数 / 市场情绪氛围条（可视化重点）——已实现（2026-12-02）

- **参考**：Ghostfolio 的 Fear & Greed Index（首页内嵌市场情绪值）。
- **功能**：首页顶部展示当日市场情绪读数（0-100，恐慌—贪婪五档），让用户对「现在是什么行情」有直觉；盯守日报可同步附带当日情绪值（日报接入为二期 P2-01 推送时顺带）。
- **已实现口径**：全部基于 `index_quotes` 里沪深300 真实收盘价自算（`server/src/modules/market/sentiment.ts`），三个子项：20 日动量（±8% 满格映射）、20 日波动率年化（10%→100 分、30%→0 分线性映射）、Wilder RSI(14)，等权平均为总分，50 为中性；固定标尺不追历史分位，历史曲线由历史行情逐日复算（近 60 个交易日），无需落库。
- **接口**：`GET /api/market/sentiment`（当日读数 + 子项明细 + 近 60 日历史 + 免责文案），已上线。
- **数据库迁移**：**不需要**（原方案曾计划 `market_sentiment` 表，实现时确认情绪值是行情的纯函数，随时可复算，省掉落库与 job）。
- **前端落点**：信号仪表盘「市场情绪」氛围条（大数字 + 档位 + 子项进度条 + 60 日迷你曲线，恐慌偏绿/贪婪偏红），已上线；`/digest` 页附带当日读数待二期推送时顺带。
- **合规**：氛围条内固定文案「情绪值为沪深300公开收盘行情的客观统计（动量/波动率/RSI），不构成投资建议」。
- **备注**：`index_quotes` 无成交量与涨跌家数字段，成交额分位、涨跌家数比等子项留作后续扩展点（需先扩展指数抓取字段）。

#### P2-04 大盘云图 / 行业板块热力图（可视化重点）

- **参考**：leek-fund 的大盘云图与板块行情（行业涨跌热力图）、FundPulse。
- **功能**：「发现页」新增板块行情模块：行业板块当日涨跌幅热力图（treemap，面积≈成交额或权重，颜色=涨跌幅），点击板块下钻成分股列表；支持从板块跳转到板块内可监测的基金（与发现页「一键添加」打通）。
- **数据方案**：复用项目既有的东方财富抓取通道，新增行业板块行情抓取（板块列表 + 涨跌幅 + 成交额 + 成分股映射），走每日/盘中同步任务；板块→基金的映射可基于已入库的重仓股数据反查（某板块成分股在某基金重仓股中的暴露度）。
- **接口**：新增 `GET /api/market/sectors`（板块涨跌列表，含缓存）与 `GET /api/market/sectors/:code/stocks`（成分股）；`GET /api/discovery/by-sector/:code`（板块关联基金，基于重仓股暴露度）。
- **数据库迁移**：需要。新增 `market_sectors`（板块快照）与 `sector_constituents`（板块成分股）表，迁移脚本随服务重启自动执行。
- **前端落点**：发现页新增「板块热力图」Tab 或独立可视化区块；ECharts treemap 实现，配色沿用项目现有红涨绿跌规范，避免高饱和荧光色导致视觉疲劳（沿用项目设计约束）。
- **合规**：热力图为客观行情展示，区块底部沿用发现页既有免责声明。

#### P2-05 净值公布状态标记（盯守感知）——已实现（2026-12-02）

- **参考**：funds / mtfund 插件——交易日实际净值更新后对应基金打「√」。
- **功能**：持仓列表每只基金显示「已公布 / 待公布」状态徽标，一眼区分净值是否已覆盖最近交易日；日报统计口径待二期推送时顺带。
- **已实现口径**：以 `index_quotes` 最新交易日为基准（指数盘中即写入当日；指数表为空时退回组合 asOfDate，此时全部视为已确认），基金最新 `nav_date >= 基准日` 即 `confirmed`，否则 `pending`；QDII 等晚披露基金自然落在「待公布」，晚间净值同步后自动转「已公布」。
- **接口**：`GET /api/holdings/summary` 的 positions 返回字段扩展 `navStatus`（confirmed / pending），已上线；dashboard 复用同一 summary，自动携带。
- **数据库迁移**：不需要（运行时计算）。
- **前端落点**：信号仪表盘与持仓页的持仓明细表基金名旁 el-tag 徽标（已公布=success / 待公布=info），移动端 DataCards 在「最新净值/净值日期」值后附加「（待公布）」，已上线。

#### P2-06 持仓重叠度检测（差异化诊断信号）

- **参考**：各基金诊断工具的持仓重叠分析（Ghostfolio X-ray 的集中度思路）。
- **功能**：基于已入库的重仓股数据，计算持仓内两两基金前十大重仓股重合率，输出：重叠度 Top 对、「组合实际暴露的前三大个股」；超过阈值时在盯守日报提示「多只基金重仓同一批股票」。只陈述事实，不给调仓建议。
- **接口**：新增 `GET /api/portfolio/overlap`（两两重合率矩阵 + 个股聚合暴露 Top N）。
- **数据库迁移**：不需要（基于 `fund_holdings` 现有数据计算，建议计算结果按交易日缓存）。
- **前端落点**：持仓页新增「组合诊断」入口，或并入盯守日报页。

#### P2-07 收益日历与贡献度分析

- **参考**：FundTick（收益日历、贡献分析）。
- **功能**：按月历格展示组合每日盈亏（红绿格子）；统计每只基金对组合的绝对收益贡献（「帮我赚了多少金额」视角），与收益率视角并列。
- **数据来源**：已有净值历史 + 交易流水，无需新数据源。
- **接口**：新增 `GET /api/portfolio/calendar?month=`（日历盈亏）、`GET /api/portfolio/contribution?window=`（区间贡献度）。
- **数据库迁移**：不需要。
- **前端落点**：收益复盘区域新增日历视图与贡献度榜单；注意信息密度控制，避免视觉疲劳（沿用项目设计约束）。

#### P2-08 目标配置偏离提示（再平衡信号）

- **参考**：Wealthfolio 的 Allocation Targets（目标配比 + drift 偏离 + 再平衡提示）。
- **功能**：用户设定目标配置比例（如按基金类型：股票型/债券型/货币型），系统按当前持仓市值计算实际比例与偏离度；偏离超过用户设定阈值时产生提醒信号（复用现有 alerts 体系）并在日报提示「偏离 X 个百分点」。只提示、不代操作。
- **数据来源**：已有持仓市值与基金类型数据（discovery 模块已建立类型映射）。
- **接口**：`POST /api/portfolio/allocation-target`（设置目标）、`GET /api/portfolio/allocation-drift`（当前 vs 目标偏离）；提醒走现有 alerts 体系，需同步扩展 `AlertMetric` 联合类型、alerts 服务 zod 枚举 + `METRIC_LABELS`、前端 `format.ts METRIC_LABEL` 三处，并新增对应 `alerts_metric_check` 约束迁移。
- **数据库迁移**：需要。`portfolio_allocation_targets` 表 + `alerts_metric_check` 约束更新，迁移脚本随服务重启自动执行。

#### 补充排期与依赖（P2-03 ~ P2-08）

| 项 | 依赖 | 迁移 | 影响面 |
|---|---|---|---|
| P2-03 情绪氛围条 | 行情抓取通道（已有）、交易日历 | `market_sentiment` | 新增 job + 接口，首页与日报各加一处展示 |
| P2-04 板块热力图 | 东财板块抓取（新增）、重仓股数据（已有）、discovery 模块（已有） | `market_sectors`、`sector_constituents` | 新增抓取 + 3 个接口，发现页新增可视化区块 |
| P2-05 净值状态标记 | 净值同步任务（已有）、交易日历 | 无 | 持仓列表接口加字段，前端徽标 |
| P2-06 重叠度检测 | `fund_holdings`（已有） | 无 | 新增 1 个诊断接口 + 日报提示 |
| P2-07 日历与贡献 | 净值历史、流水（已有） | 无 | 新增 2 个接口，复盘区新增视图 |
| P2-08 配置偏离 | 基金类型映射（已有）、alerts 体系（已有） | `portfolio_allocation_targets` + 约束更新 | 新增 2 个接口 + 提醒指标扩展三处同步 |

> 以上各项均不改变“只给信号不给决策、不代客下单”的定位：情绪、热力、诊断只做客观统计与事实陈述，不输出买卖建议；涉收益展示处按项目惯例附免责声明。优先级建议：P2-05（成本最低）→ P2-04 / P2-03（可视化重点）→ P2-06 / P2-07 → P2-08。
