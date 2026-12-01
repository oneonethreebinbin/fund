import pino from 'pino';
import { env } from '../config/env.js';

// 结构化 JSON 日志；密码/令牌等敏感字段统一脱敏
export const logger = pino({
  level: env.LOG_LEVEL,
  base: undefined,
  redact: {
    paths: [
      'password',
      '*.password',
      'token',
      '*.token',
      'authorization',
      'webhookUrl',
      '*.webhookUrl',
      'req.headers.authorization',
    ],
    censor: '[REDACTED]',
  },
});
