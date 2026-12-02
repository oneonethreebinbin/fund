import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFound } from './middleware/notFound.js';
import { authRouter } from './modules/auth/controller.js';
import { fundsRouter } from './modules/funds/controller.js';
import { transactionsRouter } from './modules/transactions/controller.js';
import { holdingsRouter } from './modules/holdings/controller.js';
import { alertsRouter } from './modules/alerts/controller.js';
import { syncRouter } from './modules/sync/controller.js';
import { dashboardRouter } from './modules/dashboard/controller.js';
import { analysisRouter } from './modules/analysis/controller.js';
import { marketRouter } from './modules/market/controller.js';
import { dcaRouter } from './modules/dca/controller.js';
import { digestRouter } from './modules/digest/controller.js';
import { discoveryRouter } from './modules/discovery/controller.js';
import { metaRouter } from './modules/meta/controller.js';
import { buildReadiness } from './modules/system/readiness.js';

export function createApp() {
  const app = express();
  // 默认不信任 X-Forwarded-For：直连部署时任何人伪造这个头就能绕过按 IP 的登录限流。
  // 在 Render 这类单层反向代理之后部署时设置 TRUST_PROXY_HOPS=1。
  if (env.TRUST_PROXY_HOPS > 0) app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(helmet());
  const origins = env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins.length ? origins : false, credentials: false }));
  app.use(express.json({ limit: '256kb' }));
  app.use(
    pinoHttp({
      logger,
      redact: { paths: ['req.headers.authorization'], censor: '[REDACTED]' },
      autoLogging: {
        ignore: (req) =>
          req.url === '/health' || req.url === '/ready' || req.url.startsWith('/api/market/stream'),
      },
    })
  );

  app.get('/health', (_req, res) => res.json({ ok: true }));

  /** 就绪检查：数据库 + 迁移状态；worker 心跳只作为信息返回（不参与 503，见 readiness.ts） */
  app.get('/ready', async (_req, res) => {
    const body = await buildReadiness();
    res.status(body.ok ? 200 : 503).json(body);
  });

  app.use('/api/auth', authRouter);
  app.use('/api/meta', metaRouter);
  app.use('/api/funds', fundsRouter);
  app.use('/api/transactions', transactionsRouter);
  app.use('/api/holdings', holdingsRouter);
  app.use('/api/alerts', alertsRouter);
  app.use('/api/sync', syncRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/analysis', analysisRouter);
  app.use('/api/market', marketRouter);
  app.use('/api/dca', dcaRouter);
  app.use('/api/digest', digestRouter);
  app.use('/api/discovery', discoveryRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
