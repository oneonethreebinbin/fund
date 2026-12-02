import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { UnauthorizedError } from '../lib/errors.js';

export interface JwtPayload {
  userId: number;
  username: string;
  /** 撤销版本：与 users.token_version 比对，改密码后旧 token 立即失效 */
  ver?: number;
  /** 用途声明：'sse' 表示仅可用于 SSE 流，不可作为通用鉴权 */
  scope?: 'sse';
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: JwtPayload;
  }
}

/** SSE ticket 有效期：短时效，即使出现在 URL 里也很快失效 */
export const SSE_TICKET_TTL = '60s';

export function signToken(payload: JwtPayload, expiresIn: string | number = env.JWT_EXPIRES_IN): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn } as jwt.SignOptions);
}

/** 签发仅用于 SSE 的短时效 ticket（带 scope，requireAuth 会拒绝它） */
export function signSseTicket(payload: JwtPayload): string {
  return signToken({ ...payload, scope: 'sse' }, SSE_TICKET_TTL);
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

/** JWT 鉴权中间件：校验 Bearer Token、拒绝 scope ticket、比对 token_version 后挂载 req.user */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      next(new UnauthorizedError());
      return;
    }
    const payload = verifyToken(header.slice(7));
    if (!payload || payload.scope) {
      next(new UnauthorizedError('登录状态无效或已过期，请重新登录'));
      return;
    }
    // 撤销校验：token 版本须与用户当前版本一致（改密码会 +1）
    const { rows } = await pool.query<{ token_version: number }>(
      'SELECT token_version FROM users WHERE id = $1',
      [payload.userId]
    );
    const row = rows[0];
    if (!row || row.token_version !== (payload.ver ?? 0)) {
      next(new UnauthorizedError('登录状态已失效，请重新登录'));
      return;
    }
    req.user = payload;
    next();
  } catch (err) {
    next(err);
  }
}
