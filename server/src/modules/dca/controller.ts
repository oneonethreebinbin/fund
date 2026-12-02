import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { dcaService, createPlanSchema, confirmOrderSchema, listOrdersQuerySchema } from './service.js';
import type { DcaOrderStatus } from '../../contracts/index.js';

export const dcaRouter = Router();
dcaRouter.use(requireAuth);

/** 定投计划列表（含下一期应扣日、待确认条数） */
dcaRouter.get(
  '/plans',
  asyncHandler(async (req, res) => {
    res.json(await dcaService.listPlans(req.user!.userId));
  })
);

dcaRouter.post(
  '/plans',
  validate({ body: createPlanSchema }),
  asyncHandler(async (req, res) => {
    res.status(201).json(await dcaService.create(req.user!.userId, req.body));
  })
);

dcaRouter.patch(
  '/plans/:id',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }), body: z.object({ enabled: z.boolean() }) }),
  asyncHandler(async (req, res) => {
    await dcaService.setEnabled(req.user!.userId, Number(req.params.id), req.body.enabled);
    res.json({ ok: true });
  })
);

dcaRouter.delete(
  '/plans/:id',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => {
    await dcaService.remove(req.user!.userId, Number(req.params.id));
    res.json({ ok: true });
  })
);

/** 生成本期（或最近漏下的期次）待确认记录，不写入流水 */
dcaRouter.post(
  '/generate',
  asyncHandler(async (req, res) => {
    res.json(await dcaService.generateDue(req.user!.userId));
  })
);

dcaRouter.get(
  '/orders',
  validate({ query: listOrdersQuerySchema }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { status: DcaOrderStatus | 'all'; limit?: number };
    res.json(
      await dcaService.listOrders(req.user!.userId, q.status === 'all' ? null : q.status, q.limit ?? 100)
    );
  })
);

/** 确认期次：按用户填写的确认份额写入正式申购流水 */
dcaRouter.post(
  '/orders/:id/confirm',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }), body: confirmOrderSchema }),
  asyncHandler(async (req, res) => {
    const result = await dcaService.confirm(req.user!.userId, Number(req.params.id), req.body);
    res.json({ ok: true, transactionId: result.transactionId });
  })
);

dcaRouter.post(
  '/orders/:id/skip',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => {
    await dcaService.skip(req.user!.userId, Number(req.params.id));
    res.json({ ok: true });
  })
);
