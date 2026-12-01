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
import { pool } from './db/pool.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  const origins = env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins.length ? origins : false, credentials: false }));
  app.use(express.json({ limit: '256kb' }));
  app.use(
    pinoHttp({
      logger,
      redact: { paths: ['req.headers.authorization'], censor: '[REDACTED]' },
      autoLogging: { ignore: (req) => req.url === '/health' || req.url.startsWith('/api/market/stream') },
    })
  );

  app.get('/health', (_req, res) => res.json({ ok: true }));

  app.get('/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: 'up' });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  app.use('/api/auth', authRouter);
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
