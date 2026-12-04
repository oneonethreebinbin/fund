import Decimal from 'decimal.js';
import type { FundType, PositionItemDTO } from '../contracts/index.js';

/**
 * 持仓账本与汇总的纯函数：不依赖 DB / 环境，可单测。
 * 金额（份额/成本/已实现收益/市值）一律用 Decimal 精确计算，与 DB NUMERIC 对齐；
 * 仅在最终输出时 toFixed 序列化为十进制字符串，避免浮点累计误差。
 */

export interface FundLedger {
  shares: Decimal;
  costBasis: Decimal;
  realized: Decimal;
  /** 累计投入本金（所有申购的金额+手续费），只增不减：用于累计收益率的稳定分母 */
  invested: Decimal;
}

export interface LedgerTxRow {
  fund_code: string;
  type: string;
  shares: string;
  amount: string;
  fee: string;
}

export interface LedgerNavRow {
  fund_code: string;
  nav_date: Date;
  unit_nav: string;
  daily_return: string | null;
}

const D = (v: string | number) => new Decimal(v);
const ZERO = new Decimal(0);

/**
 * 由交易流水重建每只基金的份额与成本（移动加权平均法，Decimal 精确）。
 * buy: 份额与成本增加；sell: 按卖出时平均成本结转已实现收益；
 * cash_dividend: 计入已实现收益；reinvest_dividend: 份额增加、成本不变。
 */
export function buildLedgers(rows: LedgerTxRow[]): Map<string, FundLedger> {
  const ledgers = new Map<string, FundLedger>();
  for (const r of rows) {
    let l = ledgers.get(r.fund_code);
    if (!l) {
      l = { shares: ZERO, costBasis: ZERO, realized: ZERO, invested: ZERO };
      ledgers.set(r.fund_code, l);
    }
    const shares = D(r.shares);
    const amount = D(r.amount);
    const fee = D(r.fee);
    switch (r.type) {
      case 'buy': {
        l.shares = l.shares.plus(shares);
        l.costBasis = l.costBasis.plus(amount).plus(fee);
        l.invested = l.invested.plus(amount).plus(fee);
        break;
      }
      case 'sell': {
        if (l.shares.lte(0)) break;
        const sold = shares.lte(l.shares) ? shares : l.shares;
        const avgCost = l.costBasis.div(l.shares);
        l.costBasis = l.costBasis.minus(avgCost.mul(sold));
        l.shares = l.shares.minus(sold);
        l.realized = l.realized.plus(amount.minus(fee).minus(avgCost.mul(sold)));
        break;
      }
      case 'cash_dividend': {
        l.realized = l.realized.plus(amount);
        break;
      }
      case 'reinvest_dividend': {
        l.shares = l.shares.plus(shares);
        break;
      }
    }
    if (l.shares.lt(1e-6)) {
      l.shares = ZERO;
      l.costBasis = ZERO;
    }
  }
  return ledgers;
}

/**
 * 由「净值日涨跌幅」反推前一交易日净值：入参是百分比（'1.5' 表示 +1.5%）。
 * 涨跌幅 ≤ -100% 时无法反推（分母为 0），返回 null。
 */
function prevNav(latestNav: Decimal, dailyReturnPct: string): Decimal | null {
  const denominator = new Decimal(1).plus(D(dailyReturnPct).div(100));
  return denominator.gt(0) ? latestNav.div(denominator) : null;
}

/**
 * 由账本汇总持仓明细与组合总计（Decimal 精确）。
 * 关键口径：已实现收益（分红、部分/全额赎回的价差）必须计入组合总收益——
 * 全额赎回的基金会从 positions 消失（shares=0），但其 realized 仍要累加到 totalReturn。
 * 累计收益率的分母用「累计投入本金」而不是「当前持仓成本」：后者会随赎回缩水，
 * 把同一笔利润除以更小的分母，越卖收益率越高；全部清仓时分母变 0，收益率会假成 0.00%。
 * 总计字段直接返回十进制字符串，与 HoldingsSummaryDTO 契约一致。
 *
 * @param sharesBeforeNav 每只基金「最新净值日之前」就持有的份额：当日盈亏只算这部分，
 *   否则当日买入（成交价已是当日收盘净值）会被这一天自身的涨跌重复扣一遍。
 */
export function summarizeLedgers(
  ledgers: Map<string, FundLedger>,
  navMap: Map<string, LedgerNavRow>,
  fundMap: Map<string, { name: string; type: FundType }>,
  sharesBeforeNav: Map<string, Decimal>
): {
  /** 最新净值日：持仓中所有「有净值」基金里最新的那个 nav_date（不是随便一只持仓的日期） */
  asOfDate: string | null;
  /** 不含 navStatus：净值公布状态需要最近交易日，由调用方（holdingsService）补齐 */
  positions: Omit<PositionItemDTO, 'navStatus'>[];
  totalCost: string;
  totalInvested: string;
  totalValue: string;
  totalRealized: string;
  dayProfit: string;
  totalReturn: string;
  totalReturnPct: string;
} {
  const positions: Omit<PositionItemDTO, 'navStatus'>[] = [];
  let totalCost = ZERO;
  let totalInvested = ZERO;
  let totalValue = ZERO;
  let totalRealized = ZERO;
  let dayProfitTotal = ZERO;
  let asOfDateMs = Number.NEGATIVE_INFINITY;
  let asOfDate: string | null = null;

  for (const [fundCode, ledger] of ledgers) {
    // 已实现收益与累计投入无论当前是否仍持有都计入总计（分红、清仓后的价差）
    totalRealized = totalRealized.plus(ledger.realized);
    totalInvested = totalInvested.plus(ledger.invested);
    if (ledger.shares.lte(0)) continue;

    const info = fundMap.get(fundCode);
    const nav = navMap.get(fundCode);
    const latestNav = nav ? D(nav.unit_nav) : null;
    const marketValue = latestNav !== null ? ledger.shares.mul(latestNav) : null;
    if (nav) {
      const ms = nav.nav_date.getTime();
      if (ms > asOfDateMs) {
        asOfDateMs = ms;
        asOfDate = nav.nav_date.toISOString().slice(0, 10);
      }
    }
    const dailyReturnPct = nav?.daily_return ?? null;
    /* 当日盈亏 = 净值日之前就持有的份额 × (当日净值 − 前一净值)。
       当日买入的部分成交价已经是当日净值，不能再吃这一天的涨跌，否则会凭空多出一笔亏损/盈利。 */
    const sharesHeld = sharesBeforeNav.get(fundCode) ?? ZERO;
    const navPrev = latestNav !== null && dailyReturnPct !== null ? prevNav(latestNav, dailyReturnPct) : null;
    const dayProfit =
      latestNav !== null && navPrev !== null
        ? (sharesHeld.gt(0) ? sharesHeld.mul(latestNav.minus(navPrev)) : ZERO)
        : null;
    const totalReturn = marketValue !== null ? marketValue.minus(ledger.costBasis).plus(ledger.realized) : null;
    const totalReturnPct = totalReturn !== null && ledger.costBasis.gt(0) ? totalReturn.div(ledger.costBasis).mul(100) : null;

    totalCost = totalCost.plus(ledger.costBasis);
    if (marketValue !== null) totalValue = totalValue.plus(marketValue);
    if (dayProfit !== null) dayProfitTotal = dayProfitTotal.plus(dayProfit);

    positions.push({
      fundCode,
      fundName: info?.name ?? fundCode,
      fundType: info?.type ?? 'other',
      shares: ledger.shares.toFixed(2),
      costBasis: ledger.costBasis.toFixed(2),
      latestNav: latestNav !== null ? latestNav.toFixed(4) : null,
      navDate: nav ? nav.nav_date.toISOString().slice(0, 10) : null,
      marketValue: marketValue !== null ? marketValue.toFixed(2) : null,
      totalReturn: totalReturn !== null ? totalReturn.toFixed(2) : null,
      totalReturnPct: totalReturnPct !== null ? totalReturnPct.toFixed(2) : null,
      dailyReturnPct,
      dayProfit: dayProfit !== null ? dayProfit.toFixed(2) : null,
    });
  }
  positions.sort((a, b) => Number(b.marketValue ?? 0) - Number(a.marketValue ?? 0));

  const totalReturn = totalValue.minus(totalCost).plus(totalRealized);
  const totalReturnPct = totalInvested.gt(0) ? totalReturn.div(totalInvested).mul(100).toFixed(2) : '0.00';
  return {
    asOfDate,
    positions,
    totalCost: totalCost.toFixed(2),
    totalInvested: totalInvested.toFixed(2),
    totalValue: totalValue.toFixed(2),
    totalRealized: totalRealized.toFixed(2),
    dayProfit: dayProfitTotal.toFixed(2),
    totalReturn: totalReturn.toFixed(2),
    totalReturnPct,
  };
}
