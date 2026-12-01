import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { digestService } from './service.js';

export const digestRouter = Router();
digestRouter.use(requireAuth);

/** 盯守日报：滚动窗口内的触发、组合变化与最接近阈值的提醒 */
digestRouter.get(
  '/',
  validate({
    query: z
      .object({ days: z.coerce.number().int().min(1).max(90).default(7) })
      .passthrough(),
  }),
  asyncHandler(async (req, res) => {
    const days = Number((req.query as { days?: number }).days ?? 7);
    res.json(await digestService.get(req.user!.userId, days));
  })
);
