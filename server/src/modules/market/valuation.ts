import { pool } from '../../db/pool.js';
import type { MarketValuationDTO, ValuationPointDTO } from '../../contracts/index.js';

/** ERP 历史序列上限：约 1 年，够画趋势 */
const HISTORY_LIMIT = 250;
/** 分位展示门槛：国债收益率接口仅回溯约 3 个月，历史靠每日任务积累，样本足够才算分位 */
const PERCENTILE_MIN_SAMPLES = 120;

export const marketValuationService = {
  /**
   * 股债性价比（FED 模型）：
   * erp = 沪深300 盈利收益率(100/PE) − 10 年期国债到期收益率，单位百分点。
   * 分位 = 当前 erp 在全部入库历史中的排名占比，越高说明股票相对债券越便宜。
   */
  async get(): Promise<MarketValuationDTO> {
    const rows = await pool.query<{ d: string; pe: string; bond_yield: string; erp: string }>(
      `SELECT trade_date::text AS d, pe::text, bond_yield::text, erp::text
       FROM market_valuation ORDER BY trade_date ASC`
    );
    const all = rows.rows;
    if (!all.length) {
      return {
        asOf: null,
        indexName: '沪深300',
        pe: null,
        earningsYieldPct: null,
        bondYieldPct: null,
        erpPct: null,
        erpPercentile: null,
        sampleCount: 0,
        history: [],
        note: '股债性价比数据尚未同步，等每日估值任务跑完后展示。',
      };
    }

    const latest = all[all.length - 1]!;
    const pe = Number(latest.pe);
    const erpValues = all.map((r) => Number(r.erp));
    const curErp = Number(latest.erp);
    // 分位：历史序列中 ≤ 当前值的占比（0-100），样本足够时才展示（收益率历史需逐日积累）
    const n = erpValues.length;
    const percentile = n >= PERCENTILE_MIN_SAMPLES ? (erpValues.filter((v) => v <= curErp).length / n * 100).toFixed(1) : null;

    const history: ValuationPointDTO[] = all.slice(-HISTORY_LIMIT).map((r) => ({
      date: r.d,
      erp: r.erp,
      bondYield: r.bond_yield,
    }));

    return {
      asOf: latest.d,
      indexName: '沪深300',
      pe: latest.pe,
      earningsYieldPct: (100 / pe).toFixed(2),
      bondYieldPct: latest.bond_yield,
      erpPct: latest.erp,
      erpPercentile: percentile,
      sampleCount: n,
      history,
      note: '股债性价比 = 沪深300盈利收益率(1/PE) − 10年期国债收益率，来自中证指数官网与中国货币网；数值越高代表股票相对债券越有吸引力。历史分位需样本逐日积累。只给信号不给决策，不构成投资建议。',
    };
  },
};
