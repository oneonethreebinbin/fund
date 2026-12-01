import { z } from 'zod';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { transactionsRepository } from './repository.js';
import { pool } from '../../db/pool.js';
import type { TransactionDTO } from '../../contracts/index.js';

export const createTransactionSchema = z.object({
  fundCode: z.string().regex(/^\d{6}$/, '基金代码为 6 位数字'),
  type: z.enum(['buy', 'sell', 'cash_dividend', 'reinvest_dividend']),
  shares: z.number().positive('份额必须大于 0'),
  amount: z.number().nonnegative('金额不能为负'),
  fee: z.number().nonnegative().default(0),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '交易日期格式 YYYY-MM-DD'),
  settleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  accountId: z.string().trim().min(1).max(32).optional(),
  note: z.string().max(128).optional(),
});

export const importTransactionsSchema = z.object({
  items: z.array(createTransactionSchema).min(1, '没有可导入的流水').max(500, '单次最多导入 500 条'),
});

function toDTO(row: {
  id: number; fund_code: string; fund_name: string; type: TransactionDTO['type'];
  shares: string; amount: string; fee: string;
  trade_date: Date; settle_date: Date | null; account_id: string; note: string | null;
}): TransactionDTO {
  return {
    id: row.id,
    fundCode: row.fund_code,
    fundName: row.fund_name,
    type: row.type,
    shares: row.shares,
    amount: row.amount,
    fee: row.fee,
    tradeDate: row.trade_date.toISOString().slice(0, 10),
    settleDate: row.settle_date ? row.settle_date.toISOString().slice(0, 10) : null,
    accountId: row.account_id,
    note: row.note,
  };
}

export const transactionsService = {
  async create(userId: number, input: z.infer<typeof createTransactionSchema>) {
    const fund = await pool.query('SELECT 1 FROM funds WHERE code = $1 AND archived_at IS NULL', [input.fundCode]);
    if (!fund.rowCount) throw new NotFoundError(`基金 ${input.fundCode}（请先在基金库中添加）`);
    // 赎回校验放到录入后的投影计算阶段提示；这里做基本口径校验
    if (input.type === 'sell' && input.shares <= 0) throw new ValidationError([{ field: 'shares', message: '赎回份额必须大于 0' }]);
    if (input.type !== 'buy' && input.type !== 'sell' && input.amount <= 0) {
      throw new ValidationError([{ field: 'amount', message: '分红金额必须大于 0' }]);
    }
    return transactionsRepository.create({
      userId,
      fundCode: input.fundCode,
      type: input.type,
      shares: input.shares,
      amount: input.amount,
      fee: input.fee,
      tradeDate: input.tradeDate,
      settleDate: input.settleDate,
      accountId: input.accountId,
      note: input.note,
    });
  },

  async list(userId: number, fundCode: string | null, accountId: string | null, page: number, pageSize: number) {
    const size = Math.min(pageSize, 100);
    const { rows, total } = await transactionsRepository.listByUser(userId, fundCode, accountId, size, (page - 1) * size);
    return { total, items: rows.map(toDTO) };
  },

  async accounts(userId: number) {
    return transactionsRepository.listAccounts(userId);
  },

  /** 批量导入：逐条校验写入，失败条目带序号返回，不中断其余条目 */
  async importMany(userId: number, items: z.infer<typeof createTransactionSchema>[]) {
    const failed: { index: number; message: string }[] = [];
    let inserted = 0;
    for (let i = 0; i < items.length; i++) {
      try {
        await this.create(userId, items[i]!);
        inserted += 1;
      } catch (err) {
        failed.push({ index: i, message: err instanceof Error ? err.message : '写入失败' });
      }
    }
    return { inserted, failed };
  },

  /** 导出为 CSV 文本（含 UTF-8 BOM，Excel 直接打开不乱码） */
  async exportCsv(userId: number): Promise<string> {
    const rows = await transactionsRepository.listAllByUser(userId);
    const head = ['交易日期', '基金代码', '基金名称', '类型', '份额', '金额', '手续费', '账户', '备注'];
    const typeLabel: Record<string, string> = { buy: '申购', sell: '赎回', cash_dividend: '现金分红', reinvest_dividend: '红利再投' };
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = [head.join(',')];
    for (const r of rows) {
      lines.push([
        r.trade_date.toISOString().slice(0, 10),
        r.fund_code,
        esc(r.fund_name),
        typeLabel[r.type] ?? r.type,
        r.shares,
        r.amount,
        r.fee,
        esc(r.account_id),
        esc(r.note ?? ''),
      ].join(','));
    }
    return `\uFEFF${lines.join('\n')}`;
  },
};
