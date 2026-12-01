import { Router } from 'express';
import { verifyToken } from '../../middleware/auth.js';
import { marketHub } from '../../market/hub.js';

export const marketRouter = Router();

/**
 * 实时行情 SSE：浏览器只需保持一条连接，服务端每 3 秒推送指数与盘中估算。
 * EventSource 不能自定义 Header，因此 token 通过查询参数传入（仍走 JWT 校验）。
 */
marketRouter.get('/stream', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const payload = verifyToken(token);
  if (!payload) {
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
