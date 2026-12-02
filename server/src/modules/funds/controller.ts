import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { fundsService } from './service.js';
import { fundsRepository } from './repository.js';
import { pool } from '../../db/pool.js';
import { NotFoundError } from '../../lib/errors.js';
import { PERIOD_DAYS, windowStart, type FundPeriod } from '../../lib/periodWindow.js';
import type { FundEstimateDTO } from '../../contracts/index.js';

/** DB 的 date 列统一转 ISO 日期串，便于按字符串比较区间 */
function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export const fundsRouter = Router();
fundsRouter.use(requireAuth);

const periodEnum = z.enum(['1m', '3m', '1y', '3y']).default('1y');
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, '基金代码须为 6 位数字') });

// 添加基金：预览档案
fundsRouter.get(
  '/lookup/:code',
  validate({ params: codeSchema }),
  asyncHandler(async (req, res) => {
    res.json(await fundsService.lookupFund(String(req.params.code)));
  })
);

// 添加基金：入库并回填净值
fundsRouter.post(
  '/',
  validate({ body: z.object({ code: z.string().regex(/^\d{6}$/, '基金代码须为 6 位数字') }) }),
  asyncHandler(async (req, res) => {
    const code = (req.body as { code: string }).code;
    res.status(201).json(await fundsService.addFund(code));
  })
);

fundsRouter.get(
  '/',
  validate({ query: z.object({ type: z.string().optional() }).passthrough() }),
  asyncHandler(async (req, res) => {
    const q = req.query as { type?: string };
    res.json(await fundsService.listFunds(q.type as never));
  })
);

fundsRouter.get(
  '/:code/nav',
  validate({
    params: z.object({ code: z.string().regex(/^\d{6}$/) }),
    query: z.object({ start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().positive().max(2000).optional() }).passthrough(),
  }),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code);
    const q = req.query as { start?: string; end?: string; limit?: number };
    res.json(await fundsService.getNavHistory(code, q.start ?? null, q.end ?? null, q.limit ?? 500));
  })
);

fundsRouter.get(
  '/:code/analytics',
  validate({
    params: z.object({ code: z.string().regex(/^\d{6}$/) }),
    query: z.object({ period: periodEnum }).passthrough(),
  }),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code);
    const period = (req.query.period as '1m' | '3m' | '1y' | '3y') ?? '1y';
    res.json(await fundsService.getAnalytics(code, period));
  })
);

// 基金 vs 基准归一化对比序列（供大屏对比图）
fundsRouter.get(
  '/:code/benchmark-series',
  validate({
    params: z.object({ code: z.string().regex(/^\d{6}$/) }),
    query: z.object({ period: periodEnum }).passthrough(),
  }),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code);
    const period = (req.query.period as FundPeriod) ?? '1y';
    const fund = await fundsRepository.getByCode(code);
    if (!fund) throw new NotFoundError(`基金 ${code}`);
    // 与 analytics 同一区间口径：按自然日回推，而不是按行数
    const navAll = await fundsRepository.getNavSeriesAsc(code, 1300);
    const lastNavDate = navAll.length ? isoDay(navAll[navAll.length - 1]!.nav_date) : null;
    const since = lastNavDate ? windowStart(lastNavDate, PERIOD_DAYS[period]) : null;
    const navRows = since ? navAll.filter((r) => isoDay(r.nav_date) >= since) : navAll;
    const bench = await fundsRepository.getBenchmark(code);
    const idxAll = bench ? await fundsRepository.getIndexSeries(bench.indexCode, 1300) : [];
    const idxRows = since ? idxAll.filter((r) => isoDay(r.trade_date) >= since) : idxAll;

    // 以首日归一化到 1.0，按日期对齐
    const navMap = new Map(navRows.map((r) => [isoDay(r.nav_date), Number(r.unit_nav)]));
    const idxMap = new Map(idxRows.map((r) => [isoDay(r.trade_date), Number(r.close)]));
    const dates = [...new Set([...navMap.keys(), ...idxMap.keys()])].sort();
    const firstNav = dates.length ? navMap.get(dates[0]!) : undefined;
    const firstIdx = dates.length ? idxMap.get(dates[0]!) : undefined;
    const items = dates
      .filter((d) => navMap.has(d))
      .map((d) => ({
        date: d,
        fund: firstNav ? navMap.get(d)! / firstNav : null,
        benchmark: firstIdx && idxMap.has(d) ? idxMap.get(d)! / firstIdx : null,
      }));
    res.json({
      code,
      benchmarkIndexCode: bench?.indexCode ?? null,
      items,
    });
  })
);

// 盘中估算（按季报前十大重仓股实时行情推算，非官方净值）
fundsRouter.get(
  '/:code/estimate',
  validate({ params: z.object({ code: z.string().regex(/^\d{6}$/) }) }),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code);
    const { rows } = await pool.query<{ as_of: Date; est_change_pct: string | null; coverage_pct: string | null }>(
      `SELECT as_of, est_change_pct::text, coverage_pct::text FROM fund_intraday_estimates WHERE fund_code = $1`,
      [code]
    );
    const row = rows[0];
    const dto: FundEstimateDTO = {
      fundCode: code,
      asOf: row ? new Date(row.as_of).toISOString() : null,
      estChangePct: row?.est_change_pct ?? null,
      coveragePct: row?.coverage_pct ?? null,
    };
    res.json(dto);
  })
);

// 基金重仓股（最新报告期快照）
fundsRouter.get(
  '/:code/holdings',
  validate({ params: z.object({ code: z.string().regex(/^\d{6}$/) }) }),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code);
    const fund = await fundsRepository.getByCode(code);
    if (!fund) throw new NotFoundError(`基金 ${code}`);
    const rows = await fundsRepository.getLatestStockHoldings(code);
    res.json({
      fundCode: code,
      reportDate: rows[0] ? rows[0].report_date.toISOString().slice(0, 10) : null,
      items: rows.map((r) => ({
        stockCode: r.stock_code,
        stockName: r.stock_name,
        industry: r.industry,
        weight: r.weight,
      })),
    });
  })
);

// 重仓股快照历史（近 4 期，报告期倒序），供调仓对比
fundsRouter.get(
  '/:code/holdings-history',
  validate({ params: z.object({ code: z.string().regex(/^\d{6}$/) }) }),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code);
    const fund = await fundsRepository.getByCode(code);
    if (!fund) throw new NotFoundError(`基金 ${code}`);
    const rows = await fundsRepository.getStockHoldingsHistory(code, 4);
    const byDate = new Map<string, { reportDate: string; items: { stockCode: string; stockName: string | null; industry: string | null; weight: string | null }[] }>();
    for (const r of rows) {
      const d = r.report_date.toISOString().slice(0, 10);
      const snap = byDate.get(d) ?? { reportDate: d, items: [] };
      snap.items.push({ stockCode: r.stock_code, stockName: r.stock_name, industry: r.industry, weight: r.weight });
      byDate.set(d, snap);
    }
    res.json({ fundCode: code, snapshots: [...byDate.values()] });
  })
);
