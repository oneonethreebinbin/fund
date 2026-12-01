import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { UnauthorizedError } from '../lib/errors.js';

export interface JwtPayload {
  userId: number;
  username: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: JwtPayload;
  }
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions);
}

/** 校验 JWT，成功返回载荷，失败返回 null（供 SSE 等无法带 Header 的场景复用） */
export function verifyToken(token: string): JwtPayload | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    if (!payload.userId) return null;
    return payload;
  } catch {
    return null;
  }
}

/** JWT 鉴权中间件：校验 Bearer Token 并挂载 req.user */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next(new UnauthorizedError());
    return;
  }
  const payload = verifyToken(header.slice(7));
  if (!payload) {
    next(new UnauthorizedError('登录状态无效或已过期，请重新登录'));
    return;
  }
  req.user = payload;
  next();
}
