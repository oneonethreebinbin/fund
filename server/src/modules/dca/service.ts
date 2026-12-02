import { z } from 'zod';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { pool } from '../../db/pool.js';
import { dcaRepository } from './repository.js';
import { isValidIsoDate } from '../../lib/tradingTime.js';
import type { DcaPlanRow, DcaOrderRow } from './repository.js';
import type { DcaOrderDTO, DcaOrderStatus, DcaPlanDTO } from '../../contracts/index.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const createPlanSchema = z
  .object({
    fundCode: z.string().regex(/^\d{6}$/, '基金代码为 6 位数字'),
    amount: z.number().positive('每期金额必须大于 0'),
    frequency: z.enum(['weekly', 'monthly']),
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    dayOfMonth: z.number().int().min(1).max(28).optional(),
    accountId: z.string().trim().min(1).max(32).optional(),
    startDate: z.string().regex(DATE_RE, '开始日期格式 YYYY-MM-DD').refine(isValidIsoDate, '开始日期不是有效日期'),
    endDate: z.string().regex(DATE_RE, '结束日期格式 YYYY-MM-DD').refine(isValidIsoDate, '结束日期不是有效日期').optional(),
    note: z.string().max(64).optional(),
  })
  .refine((v) => (v.frequency === 'weekly' ? !!v.dayOfWeek : !!v.dayOfMonth), {
    message: '按周定投需选星期几，按月定投需选每月几号',
  })
  .refine((v) => !v.endDate || v.endDate >= v.startDate, { message: '结束日期不能早于开始日期' });

export const confirmOrderSchema = z.object({
  shares: z.number().positive('确认份额必须大于 0'),
  fee: z.number().nonnegative('手续费不能为负').default(0),
  tradeDate: z.string().regex(DATE_RE, '交易日期格式 YYYY-MM-DD').refine(isValidIsoDate, '交易日期不是有效日期').optional(),
  /** 15:00 后提交：按下一交易日净值确认，交易日期自动顺延 */
  afterCutoff: z.boolean().default(false),
  note: z.string().max(128).optional(),
});

export const listOrdersQuerySchema = z
  .object({
    status: z.enum(['pending', 'confirmed', 'skipped', 'all']).default('all'),
    limit: z.coerce.number().int().positive().max(200).default(100),
  })
  .passthrough();

/* ---------- 排期计算（UTC 日期，避免时区偏移） ---------- */

function utcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86400000);
}

/** ISO 星期：周一=1 … 周日=7 */
function isoWeekday(d: Date): number {
  return ((d.getUTCDay() + 6) % 7) + 1;
}

function isoWeekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((t.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

interface ScheduleSeed {
  frequency: 'weekly' | 'monthly';
  day_of_week: number | null;
  day_of_month: number | null;
  start_date: Date;
  end_date: Date | null;
}

/** 从开始日到 limit（含），按规则展开每一期的应扣日期与期次键 */
function scheduleUntil(seed: ScheduleSeed, limit: Date): { dueDate: Date; periodKey: string }[] {
  const start = utcDate(ymd(new Date(seed.start_date)));
  const hardEnd = seed.end_date ? utcDate(ymd(new Date(seed.end_date))) : null;
  const stop = hardEnd && hardEnd.getTime() < limit.getTime() ? hardEnd : limit;
  const out: { dueDate: Date; periodKey: string }[] = [];
  if (stop.getTime() < start.getTime()) return out;

  if (seed.frequency === 'weekly') {
    const target = seed.day_of_week ?? 1;
    const first = addDays(start, (target - isoWeekday(start) + 7) % 7);
    for (let d = first; d.getTime() <= stop.getTime() && out.length < 600; d = addDays(d, 7)) {
      out.push({ dueDate: d, periodKey: isoWeekKey(d) });
    }
  } else {
    const target = seed.day_of_month ?? 1;
    let y = start.getUTCFullYear();
    let m = start.getUTCMonth();
    if (start.getUTCDate() > target) {
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
    }
    while (out.length < 600) {
      const d = new Date(Date.UTC(y, m, target));
      if (d.getTime() > stop.getTime()) break;
      out.push({ dueDate: d, periodKey: `${y}-${String(m + 1).padStart(2, '0')}` });
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
    }
  }
  return out;
}

function nextDueDate(row: DcaPlanRow, today: Date): string | null {
  if (!row.enabled) return null;
  const schedule = scheduleUntil(row, addDays(today, 60));
  const next = schedule.find((s) => s.dueDate.getTime() >= today.getTime());
  return next ? ymd(next.dueDate) : null;
}

function toPlanDTO(row: DcaPlanRow, today: Date): DcaPlanDTO {
  return {
    id: row.id,
    fundCode: row.fund_code,
    fundName: row.fund_name,
    accountId: row.account_id,
    amount: row.amount,
    frequency: row.frequency,
    dayOfWeek: row.day_of_week,
    dayOfMonth: row.day_of_month,
    startDate: ymd(new Date(row.start_date)),
    endDate: row.end_date ? ymd(new Date(row.end_date)) : null,
    enabled: row.enabled,
    note: row.note,
    nextDueDate: nextDueDate(row, today),
    pendingCount: Number(row.pending_count ?? 0),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function toOrderDTO(row: DcaOrderRow): DcaOrderDTO {
  return {
    id: row.id,
    planId: row.plan_id,
    fundCode: row.fund_code,
    fundName: row.fund_name,
    accountId: row.account_id,
    periodKey: row.period_key,
    dueDate: ymd(new Date(row.due_date)),
    amount: row.amount,
    status: row.status,
    transactionId: row.transaction_id,
    confirmedAt: row.confirmed_at ? new Date(row.confirmed_at).toISOString() : null,
  };
}

export const dcaService = {
  async listPlans(userId: number): Promise<DcaPlanDTO[]> {
    const today = todayUtc();
    return (await dcaRepository.listPlans(userId)).map((r) => toPlanDTO(r, today));
  },

  async create(userId: number, input: z.infer<typeof createPlanSchema>): Promise<DcaPlanDTO> {
    const fund = await pool.query('SELECT 1 FROM funds WHERE code = $1 AND archived_at IS NULL', [input.fundCode]);
    if (!fund.rowCount) throw new NotFoundError(`基金 ${input.fundCode}（请先在基金库中添加）`);
    const { id } = await dcaRepository.createPlan(userId, {
      fundCode: input.fundCode,
      amount: input.amount,
      frequency: input.frequency,
      dayOfWeek: input.frequency === 'weekly' ? input.dayOfWeek ?? null : null,
      dayOfMonth: input.frequency === 'monthly' ? input.dayOfMonth ?? null : null,
      accountId: input.accountId || 'default',
      startDate: input.startDate,
      endDate: input.endDate ?? null,
      note: input.note ?? null,
    });
    const row = await dcaRepository.findPlan(userId, id);
    if (!row) throw new NotFoundError(`定投计划 #${id}`);
    return toPlanDTO(row, todayUtc());
  },

  async setEnabled(userId: number, id: number, enabled: boolean): Promise<void> {
    if (!(await dcaRepository.setEnabled(userId, id, enabled))) throw new NotFoundError(`定投计划 #${id}`);
  },

  async remove(userId: number, id: number): Promise<void> {
    if (!(await dcaRepository.remove(userId, id))) throw new NotFoundError(`定投计划 #${id}`);
  },

  async listOrders(userId: number, status: DcaOrderStatus | null, limit: number): Promise<DcaOrderDTO[]> {
    return (await dcaRepository.listOrders(userId, status, limit)).map(toOrderDTO);
  },

  /**
   * 生成到期期次：只看已启用的计划，把「应扣日已到、还没生成过」的期次写为待确认。
   * 每份计划最多补最近 3 期，避免长期未开页面时一次冒出大量记录。
   */
  async generateDue(userId: number): Promise<{ generated: number; orders: DcaOrderDTO[] }> {
    const today = todayUtc();
    const plans = (await dcaRepository.listPlans(userId)).filter((p) => p.enabled);
    const existingRows = await dcaRepository.listOrderKeys(userId);
    const existing = new Map<number, Set<string>>();
    for (const r of existingRows) {
      const set = existing.get(r.plan_id) ?? new Set<string>();
      set.add(r.period_key);
      existing.set(r.plan_id, set);
    }

    const created: DcaOrderDTO[] = [];
    for (const plan of plans) {
      const seen = existing.get(plan.id) ?? new Set<string>();
      const schedule = scheduleUntil(plan, today);
      const missing = schedule.filter((s) => s.dueDate.getTime() <= today.getTime() && !seen.has(s.periodKey));
      for (const period of missing.slice(-3)) {
        const order = await dcaRepository.insertOrder(userId, plan.id, {
          periodKey: period.periodKey,
          dueDate: ymd(period.dueDate),
          amount: Number(plan.amount),
        });
        if (order) created.push(toOrderDTO(order));
      }
    }
    created.sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    return { generated: created.length, orders: created };
  },

  async confirm(userId: number, orderId: number, input: z.infer<typeof confirmOrderSchema>) {
    return dcaRepository.confirmOrder(userId, orderId, {
      shares: input.shares,
      fee: input.fee,
      tradeDate: input.tradeDate ?? null,
      afterCutoff: input.afterCutoff,
      note: input.note ?? null,
    });
  },

  async skip(userId: number, orderId: number): Promise<void> {
    if (!(await dcaRepository.skipOrder(userId, orderId))) {
      throw new ValidationError([{ field: 'status', message: '该期次不存在或已处理' }]);
    }
  },
};
