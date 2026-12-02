import { pool } from '../../db/pool.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { nextTradingDate } from '../../lib/tradingTime.js';
import type { DcaOrderStatus, DcaFrequency } from '../../contracts/index.js';

export interface DcaPlanRow {
  id: number;
  fund_code: string;
  fund_name: string;
  account_id: string;
  amount: string;
  frequency: DcaFrequency;
  day_of_week: number | null;
  day_of_month: number | null;
  start_date: Date;
  end_date: Date | null;
  enabled: boolean;
  note: string | null;
  created_at: Date;
  pending_count: string;
}

export interface DcaOrderRow {
  id: number;
  plan_id: number;
  fund_code: string;
  fund_name: string;
  account_id: string;
  period_key: string;
  due_date: Date;
  amount: string;
  status: DcaOrderStatus;
  transaction_id: number | null;
  confirmed_at: Date | null;
}

export interface DcaPlanInput {
  fundCode: string;
  amount: number;
  frequency: DcaFrequency;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  accountId: string;
  startDate: string;
  endDate: string | null;
  note: string | null;
}

export interface DcaPeriod {
  periodKey: string;
  dueDate: string;
  amount: number;
}

/** 解析确认流水的交易日期：未手填时兜底为应扣日；勾选 15:00 后提交则顺延到下一个交易日 */
function resolveConfirmTradeDate(
  input: { tradeDate: string | null; afterCutoff: boolean },
  dueDate: Date
): string {
  const base = input.tradeDate ?? new Date(dueDate).toISOString().slice(0, 10);
  return input.afterCutoff ? nextTradingDate(base) : base;
}

export const dcaRepository = {
  async listPlans(userId: number): Promise<DcaPlanRow[]> {
    const { rows } = await pool.query<DcaPlanRow>(
      `SELECT p.id, p.fund_code, f.name AS fund_name, p.account_id, p.amount::text,
              p.frequency, p.day_of_week, p.day_of_month, p.start_date, p.end_date,
              p.enabled, p.note, p.created_at,
              COALESCE(o.pending_count, '0') AS pending_count
       FROM dca_plans p
       JOIN funds f ON f.code = p.fund_code
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE status = 'pending')::text AS pending_count
         FROM dca_orders WHERE plan_id = p.id
       ) o ON true
       WHERE p.user_id = $1
       ORDER BY p.enabled DESC, p.id DESC`,
      [userId]
    );
    return rows;
  },

  async findPlan(userId: number, id: number): Promise<DcaPlanRow | null> {
    const { rows } = await pool.query<DcaPlanRow>(
      `SELECT p.id, p.fund_code, f.name AS fund_name, p.account_id, p.amount::text,
              p.frequency, p.day_of_week, p.day_of_month, p.start_date, p.end_date,
              p.enabled, p.note, p.created_at, '0' AS pending_count
       FROM dca_plans p JOIN funds f ON f.code = p.fund_code
       WHERE p.id = $1 AND p.user_id = $2`,
      [id, userId]
    );
    return rows[0] ?? null;
  },

  async createPlan(userId: number, input: DcaPlanInput): Promise<{ id: number }> {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO dca_plans (user_id, fund_code, account_id, amount, frequency, day_of_week, day_of_month, start_date, end_date, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        userId,
        input.fundCode,
        input.accountId,
        input.amount,
        input.frequency,
        input.dayOfWeek,
        input.dayOfMonth,
        input.startDate,
        input.endDate,
        input.note,
      ]
    );
    return { id: rows[0]!.id };
  },

  async setEnabled(userId: number, id: number, enabled: boolean): Promise<boolean> {
    const { rowCount } = await pool.query(
      `UPDATE dca_plans SET enabled = $1 WHERE id = $2 AND user_id = $3`,
      [enabled, id, userId]
    );
    return (rowCount ?? 0) > 0;
  },

  async remove(userId: number, id: number): Promise<boolean> {
    const { rowCount } = await pool.query(`DELETE FROM dca_plans WHERE id = $1 AND user_id = $2`, [id, userId]);
    return (rowCount ?? 0) > 0;
  },

  /** 已生成期次（用于计算下一期与去重，含已跳过/已确认） */
  async listExistingOrders(planId: number): Promise<{ due_date: Date; period_key: string }[]> {
    const { rows } = await pool.query<{ due_date: Date; period_key: string }>(
      `SELECT due_date, period_key FROM dca_orders WHERE plan_id = $1 ORDER BY due_date`,
      [planId]
    );
    return rows;
  },

  async insertOrder(userId: number, planId: number, period: DcaPeriod): Promise<DcaOrderRow | null> {
    const ins = await pool.query<{ id: number }>(
      `INSERT INTO dca_orders (plan_id, user_id, period_key, due_date, amount)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (plan_id, period_key) DO NOTHING
       RETURNING id`,
      [planId, userId, period.periodKey, period.dueDate, period.amount]
    );
    if (!ins.rows.length) return null;
    const { rows } = await pool.query<DcaOrderRow>(
      `SELECT o.id, o.plan_id, p.fund_code, f.name AS fund_name, p.account_id,
              o.period_key, o.due_date, o.amount::text, o.status, o.transaction_id, o.confirmed_at
       FROM dca_orders o
       JOIN dca_plans p ON p.id = o.plan_id
       JOIN funds f ON f.code = p.fund_code
       WHERE o.id = $1`,
      [ins.rows[0]!.id]
    );
    return rows[0] ?? null;
  },

  /** 该用户全部已生成期次的 (planId, periodKey)，用于批量去重 */
  async listOrderKeys(userId: number): Promise<{ plan_id: number; period_key: string }[]> {
    const { rows } = await pool.query<{ plan_id: number; period_key: string }>(
      `SELECT plan_id, period_key FROM dca_orders WHERE user_id = $1`,
      [userId]
    );
    return rows;
  },

  async listOrders(userId: number, status: DcaOrderStatus | null, limit: number): Promise<DcaOrderRow[]> {
    const conds = ['o.user_id = $1'];
    const params: unknown[] = [userId];
    if (status) {
      params.push(status);
      conds.push(`o.status = $${params.length}`);
    }
    params.push(limit);
    const { rows } = await pool.query<DcaOrderRow>(
      `SELECT o.id, o.plan_id, p.fund_code, f.name AS fund_name, p.account_id,
              o.period_key, o.due_date, o.amount::text, o.status, o.transaction_id, o.confirmed_at
       FROM dca_orders o
       JOIN dca_plans p ON p.id = o.plan_id
       JOIN funds f ON f.code = p.fund_code
       WHERE ${conds.join(' AND ')}
       ORDER BY o.due_date DESC, o.id DESC
       LIMIT $${params.length}`,
      params
    );
    return rows;
  },

  async skipOrder(userId: number, orderId: number): Promise<boolean> {
    const { rowCount } = await pool.query(
      `UPDATE dca_orders SET status = 'skipped' WHERE id = $1 AND user_id = $2 AND status = 'pending'`,
      [orderId, userId]
    );
    return (rowCount ?? 0) > 0;
  },

  /**
   * 确认期次：把「待确认」写成正式的申购流水，并回填 transaction_id，全程一个事务。
   * 只记录用户已经确认过的成交，系统不自动下单。
   */
  async confirmOrder(
    userId: number,
    orderId: number,
    input: { shares: number; fee: number; tradeDate: string | null; afterCutoff: boolean; note: string | null }
  ): Promise<{ transactionId: number }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{
        id: number;
        status: DcaOrderStatus;
        amount: string;
        due_date: Date;
        fund_code: string;
        account_id: string;
        period_key: string;
      }>(
        `SELECT o.id, o.status, o.amount::text, o.due_date, o.period_key, p.fund_code, p.account_id
         FROM dca_orders o JOIN dca_plans p ON p.id = o.plan_id
         WHERE o.id = $1 AND o.user_id = $2
         FOR UPDATE OF o`,
        [orderId, userId]
      );
      const order = found.rows[0];
      if (!order) throw new NotFoundError(`待确认期次 #${orderId}`);
      if (order.status !== 'pending') throw new ValidationError([{ field: 'status', message: '该期次已确认或已跳过' }]);

      const tx = await client.query<{ id: number }>(
        `INSERT INTO transactions (user_id, fund_code, type, shares, amount, fee, trade_date, account_id, note)
         VALUES ($1, $2, 'buy', $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          userId,
          order.fund_code,
          input.shares,
          order.amount,
          input.fee,
          // 15:00 后提交：按下一交易日净值确认，交易日期自动顺延（含未手填时的应扣日兜底）
          resolveConfirmTradeDate(input, order.due_date),
          order.account_id,
          input.note ?? `定投 ${order.period_key}`,
        ]
      );
      const transactionId = tx.rows[0]!.id;
      await client.query(
        `UPDATE dca_orders SET status = 'confirmed', transaction_id = $1, confirmed_at = now() WHERE id = $2`,
        [transactionId, orderId]
      );
      await client.query('COMMIT');
      return { transactionId };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  },
};
