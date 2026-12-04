import { pool } from '../../db/pool.js';
import type { FundType } from '../../contracts/index.js';

export interface LatestNavRow {
  fund_code: string;
  nav_date: Date;
  unit_nav: string;
  daily_return: string | null;
}

export const holdingsRepository = {
  async getLatestNavs(): Promise<Map<string, LatestNavRow>> {
    const { rows } = await pool.query<LatestNavRow>(
      `SELECT DISTINCT ON (fund_code) fund_code, nav_date, unit_nav::text, daily_return::text
       FROM fund_nav ORDER BY fund_code, nav_date DESC`
    );
    return new Map(rows.map((r) => [r.fund_code, r]));
  },

  async getFundsInfo(): Promise<Map<string, { name: string; type: FundType }>> {
    const { rows } = await pool.query<{ code: string; name: string; type: FundType }>(
      'SELECT code, name, type FROM funds WHERE archived_at IS NULL'
    );
    return new Map(rows.map((r) => [r.code, { name: r.name, type: r.type }]));
  },

  /** 最近交易日（以指数行情的最新日期为准；指数盘中即写入当日，净值要到晚间同步才确认） */
  async getLatestTradeDate(): Promise<string | null> {
    const { rows } = await pool.query<{ d: string | null }>('SELECT max(trade_date)::text AS d FROM index_quotes');
    return rows[0]?.d ?? null;
  },

  /** 最新报告期的全部重仓股（用于组合集中度穿透） */
  async getLatestHoldingsAll(): Promise<{ fund_code: string; report_date: Date; stock_code: string; stock_name: string | null; industry: string | null; weight: string | null }[]> {
    const { rows } = await pool.query(
      `SELECT h.fund_code, h.report_date, h.stock_code, h.stock_name, h.industry, h.weight::text
       FROM fund_stock_holdings h
       WHERE (h.fund_code, h.report_date) IN (
         SELECT fund_code, MAX(report_date) FROM fund_stock_holdings GROUP BY fund_code
       )`
    );
    return rows;
  },
};
