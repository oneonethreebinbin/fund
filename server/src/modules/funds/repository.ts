import { pool } from '../../db/pool.js';
import type { FundType } from '../../contracts/index.js';

export interface FundRow {
  code: string;
  name: string;
  type: FundType;
  manager: string | null;
  company: string | null;
}

export interface NavRow {
  nav_date: Date;
  unit_nav: string;
  accum_nav: string | null;
  daily_return: string | null;
}

export interface StockHoldingRow {
  fund_code: string;
  stock_code: string;
  stock_name: string | null;
  industry: string | null;
  weight: string | null;
  report_date: Date;
}

export const fundsRepository = {
  async list(type?: FundType): Promise<FundRow[]> {
    if (type) {
      const { rows } = await pool.query<FundRow>(
        'SELECT code, name, type, manager, company FROM funds WHERE archived_at IS NULL AND type = $1 ORDER BY code',
        [type]
      );
      return rows;
    }
    const { rows } = await pool.query<FundRow>(
      'SELECT code, name, type, manager, company FROM funds WHERE archived_at IS NULL ORDER BY code'
    );
    return rows;
  },

  async getByCode(code: string): Promise<FundRow | null> {
    const { rows } = await pool.query<FundRow>(
      'SELECT code, name, type, manager, company FROM funds WHERE code = $1 AND archived_at IS NULL',
      [code]
    );
    return rows[0] ?? null;
  },

  async getNavHistory(code: string, start: string | null, end: string | null, limit: number): Promise<NavRow[]> {
    const { rows } = await pool.query<NavRow>(
      `SELECT nav_date, unit_nav::text, accum_nav::text, daily_return::text
       FROM fund_nav
       WHERE fund_code = $1
         AND ($2::DATE IS NULL OR nav_date >= $2::DATE)
         AND ($3::DATE IS NULL OR nav_date <= $3::DATE)
       ORDER BY nav_date DESC
       LIMIT $4`,
      [code, start, end, limit]
    );
    return rows;
  },

  async getNavSeriesAsc(code: string, days: number): Promise<NavRow[]> {
    const { rows } = await pool.query<NavRow>(
      `SELECT nav_date, unit_nav::text, accum_nav::text, daily_return::text
       FROM fund_nav
       WHERE fund_code = $1
       ORDER BY nav_date DESC
       LIMIT $2`,
      [code, days]
    );
    return rows.reverse();
  },

  async getLatestStockHoldings(code: string): Promise<StockHoldingRow[]> {
    const { rows } = await pool.query<StockHoldingRow>(
      `SELECT h.* FROM fund_stock_holdings h
       WHERE h.fund_code = $1
         AND h.report_date = (SELECT MAX(report_date) FROM fund_stock_holdings WHERE fund_code = $1)
       ORDER BY h.weight DESC NULLS LAST`,
      [code]
    );
    return rows;
  },

  /** 近 N 期重仓股快照（报告期倒序），供调仓对比 */
  async getStockHoldingsHistory(code: string, periods = 4): Promise<StockHoldingRow[]> {
    const { rows } = await pool.query<StockHoldingRow>(
      `SELECT h.* FROM fund_stock_holdings h
       WHERE h.fund_code = $1
         AND h.report_date IN (
           SELECT DISTINCT report_date FROM fund_stock_holdings
           WHERE fund_code = $1 ORDER BY report_date DESC LIMIT $2
         )
       ORDER BY h.report_date DESC, h.weight DESC NULLS LAST`,
      [code, periods]
    );
    return rows;
  },

  async getBenchmark(code: string): Promise<{ indexCode: string } | null> {
    const { rows } = await pool.query<{ indexCode: string }>(
      `SELECT index_code AS "indexCode" FROM fund_benchmarks
       WHERE fund_code = $1 AND effective_to IS NULL
         AND effective_from <= CURRENT_DATE
       ORDER BY effective_from DESC LIMIT 1`,
      [code]
    );
    return rows[0] ?? null;
  },

  async getIndexSeries(indexCode: string, days: number): Promise<{ trade_date: Date; close: string }[]> {
    const { rows } = await pool.query<{ trade_date: Date; close: string }>(
      `SELECT trade_date, close::text FROM index_quotes
       WHERE index_code = $1 ORDER BY trade_date DESC LIMIT $2`,
      [indexCode, days]
    );
    return rows.reverse();
  },

  /**
   * 取某指数在「自然日窗口」内的日线，供超额收益与基金区间对齐。
   * 不能按行数取（LIMIT N）：基金有停牌/延迟披露时交易日数与指数不一致，
   * 按行数对齐会让基准起点和基金起点错开，超额收益算出来是错的。
   */
  async getIndexSeriesByDateRange(
    indexCode: string,
    startDate: string,
    endDate: string
  ): Promise<{ trade_date: Date; close: string }[]> {
    const { rows } = await pool.query<{ trade_date: Date; close: string }>(
      `SELECT trade_date, close::text FROM index_quotes
       WHERE index_code = $1 AND trade_date >= $2::date AND trade_date <= $3::date
       ORDER BY trade_date`,
      [indexCode, startDate, endDate]
    );
    return rows;
  },
};
