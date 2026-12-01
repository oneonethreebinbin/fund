import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { authService, registerSchema, loginSchema, changePasswordSchema } from './service.js';

export const authRouter = Router();

/** 登录/注册防爆破：按 IP 每 60 秒最多 10 次，响应格式与全局错误体一致 */
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: '尝试过于频繁，请一分钟后再试' } });
  },
});

authRouter.post(
  '/register',
  authLimiter,
  validate({ body: registerSchema }),
  asyncHandler(async (req, res) => {
    const result = await authService.register(req.body);
    res.status(201).json(result);
  })
);

authRouter.post(
  '/login',
  authLimiter,
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const result = await authService.login(req.body);
    res.json(result);
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await authService.me(req.user!.userId));
  })
);

authRouter.post(
  '/change-password',
  requireAuth,
  validate({ body: changePasswordSchema }),
  asyncHandler(async (req, res) => {
    await authService.changePassword(req.user!.userId, req.body);
    res.json({ ok: true });
  })
);

authRouter.patch(
  '/profile',
  requireAuth,
  validate({ body: z.object({ displayName: z.string().min(1).max(20) }) }),
  asyncHandler(async (req, res) => {
    await authService.updateProfile(req.user!.userId, req.body.displayName);
    res.json({ ok: true });
  })
);
