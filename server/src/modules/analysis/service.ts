import { pool } from '../../db/pool.js';
import { transactionsRepository } from '../transactions/repository.js';
import { holdingsRepository } from '../holdings/repository.js';
import { holdingsService } from '../holdings/service.js';
import type {
  AssetAllocationDTO,
  CorrelationDTO,
  FundType,
  OverlapItemDTO,
  PortfolioAnalyticsDTO,
  XirrDTO,
} from '../../contracts/index.js';

const ASSET_LABEL: Record<FundType, string> = {
  equity: '股票型',
  hybrid: '混合型',
  bond: '债券型',
  index: '指数型',
  money: '货币型',
  other: '其他',
};
const ASSET_ORDER: FundType[] = ['equity', 'index', 'hybrid', 'bond', 'money', 'other'];

/**
 * XIRR（资金加权收益，Money-weighted）：
 * 以申购/赎回/分红为现金流，期末持仓市值为终值，Newton 迭代求内部收益率。
 * 与组合走势的 TWR 并列展示，用来回答「我这笔钱实际赚了多少」。
 * 跨度不足 30 天时年化无意义，返回 null。
 */
function computeXirr(flows: { date: string; amount: number }[]): number | null {
  if (flows.length < 2) return null;
  if (!flows.some((f) => f.amount > 0) || !flows.some((f) => f.amount < 0)) return null;
  const sorted = [...flows].sort((a, b) => a.date.localeCompare(b.date));
  const t0 = new Date(sorted[0]!.date).getTime();
  const years = sorted.map((f) => (new Date(f.date).getTime() - t0) / 86400000 / 365);
  if (years[years.length - 1]! < 30 / 365) return null;

  const npv = (r: number) => sorted.reduce((s, f, i) => s + f.amount / Math.pow(1 + r, years[i]!), 0);
  let rate = 0.1;
  for (let i = 0; i < 120; i++) {
    const f = npv(rate);
    const h = 1e-6;
    const d = (npv(rate + h) - f) / h;
    if (!Number.isFinite(d) || Math.abs(d) < 1e-12) break;
    const next = rate - f / d;
    if (!Number.isFinite(next) || next <= -0.9999) return null;
    if (Math.abs(next - rate) < 1e-9) {
      rate = next;
      break;
    }
    rate = next;
  }
  // 残差校验：收敛失败时不返回伪造值
  if (!Number.isFinite(npv(rate)) || Math.abs(npv(rate)) > 1) return null;
  return rate;
}

function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 20) return null;
  const ma = a.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const mb = b.slice(0, n).reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den > 0 ? num / den : null;
}

export const analysisService = {
  async getOverview(userId: number): Promise<PortfolioAnalyticsDTO> {
    const [summary, txRows, stockHoldings] = await Promise.all([
      holdingsService.getSummary(userId),
      transactionsRepository.listAllByUser(userId),
      holdingsRepository.getLatestHoldingsAll(),
    ]);
    const totalValue = Number(summary.totalValue);

    /* ---- 大类资产分布：按基金类型加权市值 ---- */
    const typeMap = new Map<FundType, number>();
    for (const p of summary.positions) {
      const mv = Number(p.marketValue ?? 0);
      if (!mv) continue;
      typeMap.set(p.fundType, (typeMap.get(p.fundType) ?? 0) + mv);
    }
    const assetAllocation: AssetAllocationDTO[] = ASSET_ORDER.filter((t) => (typeMap.get(t) ?? 0) > 0).map((t) => {
      const v = typeMap.get(t)!;
      return {
        type: t,
        name: ASSET_LABEL[t],
        value: v.toFixed(2),
        weightPct: totalValue > 0 ? ((v / totalValue) * 100).toFixed(2) : '0.00',
      };
    });

    /* ---- 重叠押注：同一只股票被几只持仓基金共同持有 ---- */
    const mvByFund = new Map(summary.positions.map((p) => [p.fundCode, Number(p.marketValue ?? 0)]));
    const nameByFund = new Map(summary.positions.map((p) => [p.fundCode, p.fundName]));
    const agg = new Map<string, { name: string; industry: string | null; funds: Set<string>; value: number }>();
    for (const h of stockHoldings) {
      const mv = mvByFund.get(h.fund_code) ?? 0;
      const w = Number(h.weight);
      if (!mv || !(w > 0)) continue;
      const cur = agg.get(h.stock_code) ?? { name: h.stock_name ?? h.stock_code, industry: h.industry, funds: new Set<string>(), value: 0 };
      cur.value += (mv * w) / 100;
      cur.funds.add(h.fund_code);
      agg.set(h.stock_code, cur);
    }
    const overlap: OverlapItemDTO[] = [...agg.entries()]
      .filter(([, v]) => v.funds.size >= 2)
      .map(([code, v]) => ({
        stockCode: code,
        stockName: v.name,
        industry: v.industry,
        fundCount: v.funds.size,
        weightPct: totalValue > 0 ? ((v.value / totalValue) * 100).toFixed(2) : '0.00',
        funds: [...v.funds].map((c) => nameByFund.get(c) ?? c),
      }))
      .sort((a, b) => Number(b.weightPct) - Number(a.weightPct))
      .slice(0, 12);

    /* ---- XIRR：现金流 + 期末市值 ---- */
    const flows: { date: string; amount: number }[] = [];
    let invested = 0;
    let returned = 0;
    for (const t of txRows) {
      const date = t.trade_date.toISOString().slice(0, 10);
      const shares = Number(t.shares);
      const amount = Number(t.amount);
      const fee = Number(t.fee);
      if (t.type === 'buy' && shares > 0) {
        flows.push({ date, amount: -(amount + fee) });
        invested += amount + fee;
      } else if (t.type === 'sell' && amount > 0) {
        flows.push({ date, amount: amount - fee });
        returned += amount - fee;
      } else if (t.type === 'cash_dividend' && amount > 0) {
        flows.push({ date, amount });
        returned += amount;
      }
    }
    if (totalValue > 0) {
      const lastDate = summary.asOfDate ?? new Date().toISOString().slice(0, 10);
      flows.push({ date: lastDate, amount: totalValue });
    }
    const rate = computeXirr(flows);
    const xirr: XirrDTO = {
      pct: rate === null ? null : (rate * 100).toFixed(4),
      startDate: flows.length ? [...flows].sort((a, b) => a.date.localeCompare(b.date))[0]!.date : null,
      cashFlowCount: flows.length,
      totalInvested: invested.toFixed(2),
      totalReturned: returned.toFixed(2),
    };

    /* ---- 相关度矩阵：持仓基金日收益的 Pearson 相关系数 ---- */
    const codes = summary.positions.map((p) => p.fundCode);
    let correlation: CorrelationDTO = { codes: [], names: [], matrix: [] };
    if (codes.length >= 2) {
      const navRes = await pool.query<{ fund_code: string; nav_date: Date; unit_nav: string }>(
        `SELECT fund_code, nav_date, unit_nav::text FROM fund_nav WHERE fund_code = ANY($1) ORDER BY nav_date`,
        [codes]
      );
      const byFund = new Map<string, Map<string, number>>();
      const dateSet = new Set<string>();
      for (const r of navRes.rows) {
        const d = new Date(r.nav_date).toISOString().slice(0, 10);
        const m = byFund.get(r.fund_code) ?? new Map<string, number>();
        m.set(d, Number(r.unit_nav));
        byFund.set(r.fund_code, m);
        dateSet.add(d);
      }
      const common = [...dateSet]
        .filter((d) => codes.every((c) => byFund.get(c)?.has(d)))
        .sort()
        .slice(-250);
      if (common.length >= 21) {
        const rets = codes.map((c) => {
          const m = byFund.get(c)!;
          const out: number[] = [];
          for (let i = 1; i < common.length; i++) {
            out.push(m.get(common[i]!)! / m.get(common[i - 1]!)! - 1);
          }
          return out;
        });
        correlation = {
          codes,
          names: summary.positions.map((p) => p.fundName),
          matrix: rets.map((a) => rets.map((b) => {
            const v = pearson(a, b);
            return v === null ? null : v.toFixed(3);
          })),
        };
      }
    }

    return { xirr, assetAllocation, overlap, correlation };
  },
};
