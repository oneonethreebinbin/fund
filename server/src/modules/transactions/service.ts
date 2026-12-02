import { z } from 'zod';
import { NotFoundError } from '../../lib/errors.js';
import { transactionsRepository } from './repository.js';
import { pool } from '../../db/pool.js';
import { isValidIsoDate, nextTradingDate } from '../../lib/tradingTime.js';
import type { TransactionDTO } from '../../contracts/index.js';

const fundCodeField = z.string().regex(/^\d{6}$/, '基金代码为 6 位数字');
const tradeDateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '交易日期格式 YYYY-MM-DD')
  .refine(isValidIsoDate, '交易日期不是有效日期');
const settleDateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '交易日期格式 YYYY-MM-DD')
  .refine(isValidIsoDate, '交易日期不是有效日期')
  .optional();

const txBase = {
  fundCode: fundCodeField,
  fee: z.number().nonnegative('手续费不能为负').default(0),
  tradeDate: tradeDateField,
  /** 15:00 后提交：按下一交易日净值确认，交易日期自动顺延 */
  afterCutoff: z.boolean().default(false),
  settleDate: settleDateField,
  accountId: z.string().trim().min(1).max(32).optional(),
  note: z.string().max(128).optional(),
};

/** 按交易类型分条件校验：现金分红无份额、红利再投无金额，避免用户被迫填假值 */
export const createTransactionSchema = z.discriminatedUnion('type', [
  z.object({ ...txBase, type: z.literal('buy'), shares: z.number().positive('份额必须大于 0'), amount: z.number().nonnegative('金额不能为负') }),
  z.object({ ...txBase, type: z.literal('sell'), shares: z.number().positive('份额必须大于 0'), amount: z.number().nonnegative('金额不能为负') }),
  z.object({ ...txBase, type: z.literal('cash_dividend'), shares: z.number().nonnegative().default(0), amount: z.number().positive('分红金额必须大于 0') }),
  z.object({ ...txBase, type: z.literal('reinvest_dividend'), shares: z.number().positive('份额必须大于 0'), amount: z.number().nonnegative().default(0) }),
]);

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
    // 15:00 后提交：按下一交易日净值确认，交易日期自动顺延到下一个交易日（跳过周末与节假日）
    const tradeDate = input.afterCutoff ? nextTradingDate(input.tradeDate) : input.tradeDate;
    return transactionsRepository.create({
      userId,
      fundCode: input.fundCode,
      type: input.type,
      shares: input.shares,
      amount: input.amount,
      fee: input.fee,
      tradeDate,
      settleDate: input.settleDate,
      accountId: input.accountId,
      note: input.note,
    });
  },

  /** 修正流水：覆盖该条流水的可编辑字段（日期/份额/金额/手续费/账户/备注/基金/类型） */
  async update(userId: number, id: number, input: z.infer<typeof createTransactionSchema>) {
    const fund = await pool.query('SELECT 1 FROM funds WHERE code = $1 AND archived_at IS NULL', [input.fundCode]);
    if (!fund.rowCount) throw new NotFoundError(`基金 ${input.fundCode}（请先在基金库中添加）`);
    // 修正走的是「这条记录存的是什么」，日期按用户填的写死：
    // 不再套用 afterCutoff 顺延，否则改一条已经顺延过的记录会再往后跳一个交易日。
    const ok = await transactionsRepository.update(id, userId, {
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
    if (!ok) throw new NotFoundError(`流水 #${id}`);
  },

  /** 软删除流水：置 deleted_at 并从列表/统计/导出中排除；记录保留以便追溯与恢复 */
  async softDelete(userId: number, id: number) {
    const ok = await transactionsRepository.softDelete(id, userId);
    if (!ok) throw new NotFoundError(`流水 #${id}`);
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
    // 防 CSV 公式注入：以 = + - @ 或制表符开头的单元格会被 Excel 当公式执行，
    // 前置一个单引号让它保持纯文本（Excel 显示时会自动隐藏这个引号）。
    const esc = (v: string) => {
      const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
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
