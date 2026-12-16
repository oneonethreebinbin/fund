import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { dashboardService } from './service.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await dashboardService.getDashboard(req.user!.userId));
  })
);

// 组合分时序列（当日分钟级）：监控大屏分时图；传 fundCode 时返回单只基金的分时
dashboardRouter.get(
  '/intraday-series',
  validate({
    query: z.object({
      fundCode: z.string().regex(/^\d{6}$/).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { fundCode } = req.query as { fundCode?: string };
    res.json(await dashboardService.getIntradaySeries(req.user!.userId, fundCode));
  })
);
