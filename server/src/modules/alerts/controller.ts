import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { alertsService, createAlertSchema } from './service.js';

export const alertsRouter = Router();
alertsRouter.use(requireAuth);

alertsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await alertsService.list(req.user!.userId));
  })
);

alertsRouter.post(
  '/',
  validate({ body: createAlertSchema }),
  asyncHandler(async (req, res) => {
    const result = await alertsService.create(req.user!.userId, req.body);
    res.status(201).json(result);
  })
);

alertsRouter.patch(
  '/:id',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }), body: z.object({ enabled: z.boolean() }) }),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    await alertsService.setEnabled(req.user!.userId, id, req.body.enabled);
    res.json({ ok: true });
  })
);

alertsRouter.delete(
  '/:id',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    await alertsService.remove(req.user!.userId, id);
    res.json({ ok: true });
  })
);

alertsRouter.get(
  '/events',
  validate({
    query: z.object({ alertId: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().positive().max(200).optional() }).passthrough(),
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as { alertId?: number; limit?: number };
    res.json(await alertsService.listEvents(req.user!.userId, q.alertId ? Number(q.alertId) : null, q.limit ?? 50));
  })
);
