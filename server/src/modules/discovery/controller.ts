import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { discoveryService } from './service.js';
import { RANK_SORTS } from '../../fetcher/eastmoney.js';

export const discoveryRouter = Router();
discoveryRouter.use(requireAuth);

// 与东财 ft 类型码对应的内部筛选值
const ftEnum = z.enum(['all', 'gp', 'hh', 'zq', 'zs', 'qdii', 'fof', 'hb']).default('all');
const sortEnum = z.enum(RANK_SORTS).default('y1');
const typeEnum = z.enum(['equity', 'hybrid', 'bond', 'index', 'money', 'other']).optional();
const pageSchema = z.coerce.number().int().positive().max(1000).default(1);
const pageSizeSchema = z.coerce.number().int().positive().min(5).max(50).default(20);

const paging = z.object({ page: pageSchema, pageSize: pageSizeSchema }).passthrough();

// 热门榜（天天基金公开排行，仅展示历史收益，不构成任何建议）
discoveryRouter.get(
  '/hot',
  validate({ query: z.object({ ft: ftEnum, sort: sortEnum }).extend(paging.shape).passthrough() }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { ft: string; sort: 'm3' | 'ytd' | 'y1'; page: number; pageSize: number };
    res.json(await discoveryService.hotFunds(q.ft, q.sort, q.page, q.pageSize));
  })
);

// 全量基金库检索
discoveryRouter.get(
  '/search',
  validate({ query: z.object({ key: z.string().max(32).optional(), type: typeEnum }).extend(paging.shape).passthrough() }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { key?: string; type?: string; page: number; pageSize: number };
    res.json(await discoveryService.searchFunds(q.key ?? '', q.type ?? null, q.page, q.pageSize));
  })
);
