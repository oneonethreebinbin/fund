import { Router } from 'express';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { holdingsService } from './service.js';

export const holdingsRouter = Router();
holdingsRouter.use(requireAuth);

/** ?account= 可选：按账户口径统计，缺省为全部账户合计 */
holdingsRouter.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const account = typeof req.query.account === 'string' && req.query.account ? req.query.account : null;
    res.json(await holdingsService.getSummary(req.user!.userId, account));
  })
);

holdingsRouter.get(
  '/concentration',
  asyncHandler(async (req, res) => {
    const account = typeof req.query.account === 'string' && req.query.account ? req.query.account : null;
    res.json(await holdingsService.getConcentration(req.user!.userId, account));
  })
);
