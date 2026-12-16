import { Router } from 'express';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { dashboardService } from './service.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await dashboardService.getDashboard(req.user!.userId));
  })
);

// 组合分时序列（当日分钟级）：监控大屏分时图
dashboardRouter.get(
  '/intraday-series',
  asyncHandler(async (req, res) => {
    res.json(await dashboardService.getIntradaySeries(req.user!.userId));
  })
);
