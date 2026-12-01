import type { ErrorRequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  // 请求体 JSON 解析失败：返回 400 而非 500
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: '请求体不是合法的 JSON' } });
    return;
  }
  logger.error({ err, reqId: (req as { id?: string }).id, path: req.path }, '未捕获异常');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } });
};
