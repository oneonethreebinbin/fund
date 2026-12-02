import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { transactionsService, createTransactionSchema, importTransactionsSchema } from './service.js';

export const transactionsRouter = Router();
transactionsRouter.use(requireAuth);

transactionsRouter.post(
  '/',
  validate({ body: createTransactionSchema }),
  asyncHandler(async (req, res) => {
    const result = await transactionsService.create(req.user!.userId, req.body);
    res.status(201).json(result);
  })
);

/** 修正流水：把这条流水的可编辑字段整体覆盖（含交易日期，用于纠正录错） */
transactionsRouter.patch(
  '/:id',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }), body: createTransactionSchema }),
  asyncHandler(async (req, res) => {
    await transactionsService.update(req.user!.userId, Number(req.params.id), req.body);
    res.json({ ok: true });
  })
);

/** 删除流水（软删除：置 deleted_at，保留记录可恢复/可追溯） */
transactionsRouter.delete(
  '/:id',
  validate({ params: z.object({ id: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => {
    await transactionsService.softDelete(req.user!.userId, Number(req.params.id));
    res.json({ ok: true });
  })
);

/** 账户清单（多账户记账） */
transactionsRouter.get(
  '/accounts',
  asyncHandler(async (req, res) => {
    res.json(await transactionsService.accounts(req.user!.userId));
  })
);

/** 导出全部流水为 CSV */
transactionsRouter.get(
  '/export',
  asyncHandler(async (req, res) => {
    const csv = await transactionsService.exportCsv(req.user!.userId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fund-transactions.csv"');
    res.send(csv);
  })
);

/** 批量导入（前端解析 CSV 后提交结构化条目） */
transactionsRouter.post(
  '/import',
  validate({ body: importTransactionsSchema }),
  asyncHandler(async (req, res) => {
    res.json(await transactionsService.importMany(req.user!.userId, req.body.items));
  })
);

transactionsRouter.get(
  '/',
  validate({
    query: z.object({
      fundCode: z.string().regex(/^\d{6}$/).optional(),
      accountId: z.string().max(32).optional(),
      page: z.coerce.number().int().positive().default(1),
      pageSize: z.coerce.number().int().positive().default(20),
    }).passthrough(),
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as { fundCode?: string; accountId?: string; page?: number; pageSize?: number };
    res.json(
      await transactionsService.list(
        req.user!.userId,
        q.fundCode ?? null,
        q.accountId ?? null,
        q.page ?? 1,
        q.pageSize ?? 20
      )
    );
  })
);
