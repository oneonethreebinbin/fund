import { pool, withTransaction } from '../../db/pool.js';
import type { TransactionType } from '../../contracts/index.js';

export interface TxRow {
  id: number;
  fund_code: string;
  fund_name: string;
  type: TransactionType;
  shares: string;
  amount: string;
  fee: string;
  trade_date: Date;
  settle_date: Date | null;
  account_id: string;
  note: string | null;
}

export interface TxInput {
  userId: number;
  fundCode: string;
  type: TransactionType;
  shares: number;
  amount: number;
  fee: number;
  tradeDate: string;
  settleDate?: string;
  accountId?: string;
  note?: string;
}

export const transactionsRepository = {
  async create(input: TxInput): Promise<{ id: number }> {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO transactions (user_id, fund_code, type, shares, amount, fee, trade_date, settle_date, account_id, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [input.userId, input.fundCode, input.type, input.shares, input.amount, input.fee, input.tradeDate, input.settleDate ?? null, input.accountId ?? 'default', input.note ?? null]
    );
    return { id: rows[0]!.id };
  },

  /** 修正流水：覆盖除 id/user_id/created_at 外的字段；返回是否命中该用户的记录 */
  async update(id: number, userId: number, input: TxInput): Promise<boolean> {
    const { rowCount } = await pool.query(
      `UPDATE transactions
       SET fund_code = $1, type = $2, shares = $3, amount = $4, fee = $5,
           trade_date = $6, settle_date = $7, account_id = $8, note = $9
       WHERE id = $10 AND user_id = $11 AND deleted_at IS NULL`,
      [input.fundCode, input.type, input.shares, input.amount, input.fee, input.tradeDate, input.settleDate ?? null, input.accountId ?? 'default', input.note ?? null, id, userId]
    );
    return (rowCount ?? 0) > 0;
  },

  /** 软删除流水：置 deleted_at（幂等），记录保留以便追溯/恢复；返回是否命中该用户的记录 */
  async softDelete(id: number, userId: number): Promise<boolean> {
    return withTransaction(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE transactions SET deleted_at = COALESCE(deleted_at, now()) WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      if (!rowCount) return false;
      // 由定投确认生成的流水被删掉后，期次回到「待确认」并断开 transaction_id：
      // 软删不会触发 dca_orders 的 ON DELETE SET NULL，不处理就会出现
      // 「期次显示已确认、对应流水却不存在」的悬挂状态。
      await client.query(
        `UPDATE dca_orders
         SET status = 'pending', transaction_id = NULL, confirmed_at = NULL
         WHERE transaction_id = $1 AND user_id = $2`,
        [id, userId]
      );
      return true;
    });
  },

  /** 流水分页：可按基金、账户筛选（已软删除的不计入） */
  async listByUser(
    userId: number,
    fundCode: string | null,
    accountId: string | null,
    limit: number,
    offset: number
  ): Promise<{ rows: TxRow[]; total: number }> {
    const conds = ['t.user_id = $1', 't.deleted_at IS NULL'];
    const params: unknown[] = [userId];
    if (fundCode) {
      params.push(fundCode);
      conds.push(`t.fund_code = $${params.length}`);
    }
    if (accountId) {
      params.push(accountId);
      conds.push(`t.account_id = $${params.length}`);
    }
    const where = `WHERE ${conds.join(' AND ')}`;
    const { rows } = await pool.query<TxRow>(
      `SELECT t.id, t.fund_code, f.name AS fund_name, t.type,
              t.shares::text, t.amount::text, t.fee::text,
              t.trade_date, t.settle_date, t.account_id, t.note
       FROM transactions t JOIN funds f ON f.code = t.fund_code
       ${where}
       ORDER BY t.trade_date DESC, t.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    const totalRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM transactions t ${where}`,
      params
    );
    return { rows, total: Number(totalRes.rows[0]?.count ?? 0) };
  },

  async listAllByUser(userId: number): Promise<TxRow[]> {
    const { rows } = await pool.query<TxRow>(
      `SELECT t.id, t.fund_code, f.name AS fund_name, t.type,
              t.shares::text, t.amount::text, t.fee::text,
              t.trade_date, t.settle_date, t.account_id, t.note
       FROM transactions t JOIN funds f ON f.code = t.fund_code
       WHERE t.user_id = $1 AND t.deleted_at IS NULL
       ORDER BY t.fund_code, t.trade_date, t.id`,
      [userId]
    );
    return rows;
  },

  /** 该用户用过的账户清单 */
  async listAccounts(userId: number): Promise<{ accountId: string; count: string }[]> {
    const { rows } = await pool.query<{ accountId: string; count: string }>(
      `SELECT account_id AS "accountId", COUNT(*)::text AS count
       FROM transactions WHERE user_id = $1 AND deleted_at IS NULL
       GROUP BY account_id ORDER BY account_id`,
      [userId]
    );
    return rows;
  },
};
