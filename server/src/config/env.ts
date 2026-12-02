import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TZ: z.string().default('Asia/Shanghai'),
  HOST: z.string().default('127.0.0.1'),
  JWT_SECRET: z.string().min(8).default('dev-only-secret-change-me'),
  JWT_EXPIRES_IN: z.string().default('24h'),
  DATABASE_URL: z.string().url().refine((v) => v.startsWith('postgres://') || v.startsWith('postgresql://'), 'DATABASE_URL 必须是 postgres 连接串'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  // 单进程部署（Render 免费档等单服务场景）设为 true：API 进程内嵌定时调度器，不再单独跑 worker
  EMBED_WORKER: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  WECOM_WEBHOOK_URL: z.string().default(''),
  NAV_CRON: z.string().default('0 16-23 * * 1-5'),
  ALERT_CRON: z.string().default('*/5 * * * *'),
  OUTBOX_CRON: z.string().default('* * * * *'),
  JOB_LOCK_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(900),
  /** job_runs 保留天数：超过后由每日维护任务清理，避免表无限增长 */
  JOB_RUN_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  /** 反向代理跳数：直连为 0（不信任 X-Forwarded-For），在 Render 等单层代理后设为 1 */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  NAV_RECONCILE_LOOKBACK_DAYS: z.coerce.number().int().positive().default(5),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  // eslint-disable-next-line no-console
  console.error(`[env] 配置校验失败，快速退出: ${issues}`);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';

if (isProd && env.JWT_SECRET === 'dev-only-secret-change-me') {
  // eslint-disable-next-line no-console
  console.error('[env] 生产环境必须设置独立的强 JWT_SECRET，禁止使用默认开发密钥，快速退出');
  process.exit(1);
}
