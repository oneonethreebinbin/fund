import { Router } from 'express';
import { requireAuth, signSseTicket, verifyToken } from '../../middleware/auth.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { marketHub } from '../../market/hub.js';
import { marketSentimentService } from './sentiment.js';
import { marketValuationService } from './valuation.js';

export const marketRouter = Router();

/** 恐贪指数（自算）：首页市场情绪氛围条数据源 */
marketRouter.get(
  '/sentiment',
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json(await marketSentimentService.get());
  })
);

/** 股债性价比（FED 模型）：沪深300 盈利收益率 − 10 年期国债收益率 */
marketRouter.get(
  '/valuation',
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json(await marketValuationService.get());
  })
);

/**
 * 签发 SSE 专用短时效 ticket：EventSource 不能自定义 Header、只能走 URL，
 * 故用 60s 有效、scope='sse' 的 ticket 替代长期 JWT，避免长期 token 泄露进日志/历史。
 */
marketRouter.post('/stream-ticket', requireAuth, (req, res) => {
  res.json({ ticket: signSseTicket({ userId: req.user!.userId, username: req.user!.username, ver: req.user!.ver }) });
});

/**
 * 实时行情 SSE：浏览器只需保持一条连接，服务端每 3 秒推送指数与盘中估算。
 * 仅接受 scope='sse' 的短时效 ticket。
 */
marketRouter.get('/stream', (req, res) => {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const payload = verifyToken(ticket);
  if (!payload || payload.scope !== 'sse') {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: '登录状态无效或已过期，请重新登录' } });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write('retry: 3000\n\n');

  const unsubscribe = marketHub.subscribe(res);
  req.on('close', unsubscribe);
});
