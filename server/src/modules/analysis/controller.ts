import { Router } from 'express';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { analysisService } from './service.js';

export const analysisRouter = Router();
analysisRouter.use(requireAuth);

/** 组合深度分析：XIRR、大类资产、重叠押注、基金相关度 */
analysisRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    res.json(await analysisService.getOverview(req.user!.userId));
  })
);
