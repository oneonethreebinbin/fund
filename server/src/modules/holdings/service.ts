import { transactionsRepository } from '../transactions/repository.js';
import { holdingsRepository } from './repository.js';
import { pool } from '../../db/pool.js';
import type { ConcentrationDTO, ContributionItemDTO, HoldingsSummaryDTO, IndustryWeightDTO, MonthlyReturnDTO, PeriodReturnDTO, PortfolioPointDTO, PortfolioSeriesDTO, PositionItemDTO, TopStockDTO, YearlyReturnDTO } from '../../contracts/index.js';

export const SUMMARY_CALCULATION_VERSION = 'ledger-v1';

interface FundLedger {
  shares: number;
  costBasis: number;
  realized: number;
}

/**
 * 由交易流水重建每只基金的份额与成本（移动加权平均法）。
 * buy: 份额与成本增加；sell: 按卖出时平均成本结转已实现收益；
 * cash_dividend: 计入已实现收益；reinvest_dividend: 份额增加、成本不变。
 */
export function buildLedgers(rows: { fund_code: string; type: string; shares: string; amount: string; fee: string }[]): Map<string, FundLedger> {
  const ledgers = new Map<string, FundLedger>();
  for (const r of rows) {
    let l = ledgers.get(r.fund_code);
    if (!l) {
      l = { shares: 0, costBasis: 0, realized: 0 };
      ledgers.set(r.fund_code, l);
    }
    const shares = Number(r.shares);
    const amount = Number(r.amount);
    const fee = Number(r.fee);
    switch (r.type) {
      case 'buy': {
        l.shares += shares;
        l.costBasis += amount + fee;
        break;
      }
      case 'sell': {
        if (l.shares <= 0) break;
        const sold = Math.min(shares, l.shares);
        const avgCost = l.costBasis / l.shares;
        l.costBasis -= avgCost * sold;
        l.shares -= sold;
        l.realized += amount - fee - avgCost * sold;
        break;
      }
      case 'cash_dividend': {
        l.realized += amount;
        break;
      }
      case 'reinvest_dividend': {
        l.shares += shares;
        break;
      }
    }
    if (l.shares < 1e-6) {
      l.shares = 0;
      l.costBasis = 0;
    }
  }
  return ledgers;
}

export const holdingsService = {
  /** 组合收益汇总：份额与成本由流水投影，市值以最新已验证净值计算；可按账户筛选 */
  async getSummary(userId: number, accountId: string | null = null): Promise<HoldingsSummaryDTO> {
    const [allTxRows, navMap, fundMap] = await Promise.all([
      transactionsRepository.listAllByUser(userId),
      holdingsRepository.getLatestNavs(),
      holdingsRepository.getFundsInfo(),
    ]);
    const txRows = accountId ? allTxRows.filter((r) => r.account_id === accountId) : allTxRows;
    const ledgers = buildLedgers(txRows);

    const positions: PositionItemDTO[] = [];
    let totalCost = 0;
    let totalValue = 0;
    let dayProfitTotal = 0;

    for (const [fundCode, ledger] of ledgers) {
      if (ledger.shares <= 0) continue;
      const info = fundMap.get(fundCode);
      const nav = navMap.get(fundCode);
      const latestNav = nav ? Number(nav.unit_nav) : null;
      const marketValue = latestNav !== null ? ledger.shares * latestNav : null;
      const dailyReturnPct = nav?.daily_return ?? null;
      const dayProfit = marketValue !== null && dailyReturnPct !== null ? (marketValue * Number(dailyReturnPct)) / 100 : null;
      const totalReturn = marketValue !== null ? marketValue - ledger.costBasis + ledger.realized : null;
      const totalReturnPct = totalReturn !== null && ledger.costBasis > 0 ? (totalReturn / ledger.costBasis) * 100 : null;

      totalCost += ledger.costBasis;
      if (marketValue !== null) totalValue += marketValue;
      if (dayProfit !== null) dayProfitTotal += dayProfit;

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

    const totalReturn = totalValue - totalCost;
    return {
      asOfDate: positions[0]?.navDate ?? null,
      totalCost: totalCost.toFixed(2),
      totalValue: totalValue.toFixed(2),
      totalReturn: totalReturn.toFixed(2),
      totalReturnPct: totalCost > 0 ? ((totalReturn / totalCost) * 100).toFixed(2) : '0.00',
      dayProfit: dayProfitTotal.toFixed(2),
      positions,
    };
  },

  /**
   * 组合累计收益曲线（时间加权 TWR）：
   * 逐交易日用净值投影市值，当日现金流按流入流出修正后计算日收益并连乘。
   * r_d = (V_d - 当日净流入) / V_{d-1} - 1；累计 = Π(1 + r_d) - 1。
   * 区间收益为窗口内日收益连乘，不受追加/赎回时点摊薄。
   * 基准：沪深300 同区间首日归一。
   */
  async getPortfolioSeries(userId: number): Promise<PortfolioSeriesDTO> {
    const empty: PortfolioSeriesDTO = {
      points: [],
      periodReturns: [],
      benchmarkIndexCode: '000300',
      contribution: [],
      monthlyReturns: [],
      yearlyReturns: [],
      drawdown: [],
    };
    const txRows = await transactionsRepository.listAllByUser(userId);
    if (!txRows.length) return empty;
    const codes = [...new Set(txRows.map((r) => r.fund_code))];
    const firstTx = txRows.reduce((min, r) => (r.trade_date < min ? r.trade_date : min), txRows[0]!.trade_date);

    const [navRes, benchRes] = await Promise.all([
      pool.query<{ fund_code: string; nav_date: Date; unit_nav: string }>(
        `SELECT fund_code, nav_date, unit_nav::text FROM fund_nav
         WHERE fund_code = ANY($1) AND nav_date >= $2 ORDER BY fund_code, nav_date`,
        [codes, firstTx]
      ),
      pool.query<{ trade_date: Date; close: string }>(
        `SELECT trade_date, close::text FROM index_quotes
         WHERE index_code = '000300' AND trade_date >= $1 ORDER BY trade_date`,
        [firstTx]
      ),
    ]);

    const fundNavs = new Map<string, { date: string; nav: number }[]>();
    for (const r of navRes.rows) {
      const arr = fundNavs.get(r.fund_code) ?? [];
      arr.push({ date: new Date(r.nav_date).toISOString().slice(0, 10), nav: Number(r.unit_nav) });
      fundNavs.set(r.fund_code, arr);
    }
    const bench = benchRes.rows.map((r) => ({ date: new Date(r.trade_date).toISOString().slice(0, 10), close: Number(r.close) }));

    const dateSet = new Set<string>();
    for (const arr of fundNavs.values()) for (const p of arr) dateSet.add(p.date);
    const dates = [...dateSet].sort();
    if (!dates.length) return empty;

    const txs = [...txRows].sort((a, b) => a.trade_date.getTime() - b.trade_date.getTime() || a.id - b.id);
    const iso = (d: Date) => d.toISOString().slice(0, 10);

    const ledgers = new Map<string, { shares: number; cost: number; realized: number }>();
    const navPointers = new Map<string, number>();
    const lastNav = new Map<string, number>();
    const benchMap = new Map(bench.map((p) => [p.date, p.close]));
    let ti = 0;
    let prevValue: number | null = null;
    let lastBench: number | null = null;
    let cum = 1;
    const dailyR: { date: string; r: number }[] = [];
    const raw: { date: string; value: number; pct: number | null; benchPct: number | null }[] = [];
    /* 归因：逐基金累计价格损益（上一交易日份额 × 当日净值变动） */
    const perFundContrib = new Map<string, number>();
    const prevState = new Map<string, { shares: number; nav: number }>();

    for (const d of dates) {
      let flow = 0;
      while (ti < txs.length && iso(txs[ti]!.trade_date) <= d) {
        const t = txs[ti++]!;
        const l = ledgers.get(t.fund_code) ?? { shares: 0, cost: 0, realized: 0 };
        const shares = Number(t.shares);
        const amount = Number(t.amount);
        const fee = Number(t.fee);
        switch (t.type) {
          case 'buy':
            l.shares += shares;
            l.cost += amount + fee;
            flow += amount + fee;
            break;
          case 'sell': {
            if (l.shares > 0) {
              const sold = Math.min(shares, l.shares);
              const avg = l.cost / l.shares;
              l.cost -= avg * sold;
              l.shares -= sold;
              l.realized += amount - fee - avg * sold;
              flow -= amount - fee;
            }
            break;
          }
          case 'cash_dividend':
            l.realized += amount;
            flow -= amount;
            break;
          case 'reinvest_dividend':
            l.shares += shares;
            break;
        }
        ledgers.set(t.fund_code, l);
      }

      let value = 0;
      const todayState = new Map<string, { shares: number; nav: number }>();
      for (const [code, arr] of fundNavs) {
        const p = navPointers.get(code) ?? -1;
        let np = p;
        while (np + 1 < arr.length && arr[np + 1]!.date <= d) np++;
        if (np !== p) {
          navPointers.set(code, np);
          lastNav.set(code, arr[np]!.nav);
        }
        const l = ledgers.get(code);
        const nav = lastNav.get(code);
        if (l && l.shares > 0 && nav !== undefined) {
          value += l.shares * nav;
          todayState.set(code, { shares: l.shares, nav });
          const prev = prevState.get(code);
          if (prev) {
            perFundContrib.set(code, (perFundContrib.get(code) ?? 0) + prev.shares * (nav - prev.nav));
          }
        }
      }
      for (const code of [...prevState.keys()]) if (!todayState.has(code)) prevState.delete(code);
      for (const [code, s] of todayState) prevState.set(code, s);

      if (benchMap.has(d)) lastBench = benchMap.get(d)!;
      const benchPct = lastBench !== null && bench[0] ? ((lastBench / bench[0].close - 1) * 100) : null;

      let r: number | null = null;
      if (prevValue !== null && prevValue > 1e-9) {
        const candidate = (value - flow) / prevValue - 1;
        if (Number.isFinite(candidate)) {
          r = candidate;
          cum *= 1 + r;
          dailyR.push({ date: d, r });
        }
      }
      prevValue = value;
      raw.push({ date: d, value, pct: (cum - 1) * 100, benchPct });
    }

    // 控制点数：均匀抽稀到 ≤ 500 点，末点必留
    const step = Math.ceil(raw.length / 500);
    const points: PortfolioPointDTO[] = raw
      .filter((_, i) => i % step === 0 || i === raw.length - 1)
      .map((p) => ({
        date: p.date,
        value: p.value.toFixed(2),
        returnPct: p.pct === null ? null : p.pct.toFixed(4),
        benchmarkPct: p.benchPct === null ? null : p.benchPct.toFixed(4),
      }));

    // 区间收益：窗口内日收益连乘（时间加权）
    const lastDate = new Date(dates[dates.length - 1]!);
    const chain = (days: number | null, fixedFrom?: Date): string | null => {
      const from = fixedFrom ?? new Date(lastDate.getTime() - days! * 86400000);
      let c = 1;
      let any = false;
      for (const p of dailyR) {
        if (new Date(p.date).getTime() >= from.getTime()) {
          c *= 1 + p.r;
          any = true;
        }
      }
      return any ? ((c - 1) * 100).toFixed(4) : null;
    };
    const periodReturns: PeriodReturnDTO[] = [
      { key: 'p1m', label: '近1月', returnPct: chain(30) },
      { key: 'p3m', label: '近3月', returnPct: chain(91) },
      { key: 'ytd', label: '今年以来', returnPct: chain(0, new Date(lastDate.getFullYear(), 0, 1)) },
      { key: 'p1y', label: '近1年', returnPct: chain(365) },
      { key: 'all', label: '成立以来', returnPct: chain(0, new Date(dates[0]!)) },
    ];

    /* 归因：各基金价格损益（真实金额，可加总为组合价格损益） */
    const nameMap = new Map(txRows.map((r) => [r.fund_code, r.fund_name]));
    const totalAbs = [...perFundContrib.values()].reduce((a, b) => a + Math.abs(b), 0);
    const contribution: ContributionItemDTO[] = [...perFundContrib.entries()]
      .map(([code, amount]) => ({
        fundCode: code,
        fundName: nameMap.get(code) ?? code,
        amount: amount.toFixed(2),
        weightPct: totalAbs > 0 ? ((Math.abs(amount) / totalAbs) * 100).toFixed(2) : '0.00',
      }))
      .sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)));

    /* 月度与年度收益：日收益按期连乘（时间加权） */
    const monthMap = new Map<string, number>();
    const yearMap = new Map<string, number>();
    for (const p of dailyR) {
      const m = p.date.slice(0, 7);
      const y = p.date.slice(0, 4);
      monthMap.set(m, (monthMap.get(m) ?? 1) * (1 + p.r));
      yearMap.set(y, (yearMap.get(y) ?? 1) * (1 + p.r));
    }
    const monthlyReturns: MonthlyReturnDTO[] = [...monthMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, v]) => ({ month, pct: ((v - 1) * 100).toFixed(4) }));
    const yearlyReturns: YearlyReturnDTO[] = [...yearMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([year, v]) => ({ year, pct: ((v - 1) * 100).toFixed(4) }));

    /* 水下曲线：相对历史高点的回撤 */
    let peak = 0;
    const drawdownAll: { date: string; pct: string }[] = [];
    for (const p of raw) {
      if (p.pct === null) continue;
      const c = 1 + p.pct / 100;
      if (c > peak) peak = c;
      drawdownAll.push({ date: p.date, pct: (peak > 0 ? (c / peak - 1) * 100 : 0).toFixed(4) });
    }
    const drawdown = drawdownAll.filter((_, i) => i % step === 0 || i === drawdownAll.length - 1);

    return { points, periodReturns, benchmarkIndexCode: '000300', contribution, monthlyReturns, yearlyReturns, drawdown };
  },

  /** 集中度透视：穿透持仓基金重仓股 → 行业分布与个股集中度 */
  async getConcentration(userId: number, accountId: string | null = null): Promise<ConcentrationDTO> {
    const summary = await this.getSummary(userId, accountId);
    const stockHoldings = await holdingsRepository.getLatestHoldingsAll();
    const byFund = new Map<string, typeof stockHoldings>();
    for (const h of stockHoldings) {
      const list = byFund.get(h.fund_code) ?? [];
      list.push(h);
      byFund.set(h.fund_code, list);
    }

    const totalValue = Number(summary.totalValue);
    const industryMap = new Map<string, number>();
    const stockMap = new Map<string, { name: string; industry: string | null; weight: number; funds: Set<string> }>();
    let reportDate: string | null = null;
    let covered = 0;

    for (const pos of summary.positions) {
      const holdings = byFund.get(pos.fundCode);
      const mv = Number(pos.marketValue);
      if (!holdings?.length || !mv) continue;
      if (!reportDate || holdings[0]!.report_date.toISOString().slice(0, 10) > reportDate) {
        reportDate = holdings[0]!.report_date.toISOString().slice(0, 10);
      }
      for (const h of holdings) {
        const w = Number(h.weight);
        if (!Number.isFinite(w) || w <= 0) continue;
        const contribution = (mv * w) / 100;
        covered += contribution;
        const industry = h.industry ?? '其他';
        industryMap.set(industry, (industryMap.get(industry) ?? 0) + contribution);
        const key = h.stock_code;
        const s = stockMap.get(key) ?? { name: h.stock_name ?? h.stock_code, industry: h.industry, weight: 0, funds: new Set<string>() };
        s.weight += contribution;
        s.funds.add(pos.fundName);
        stockMap.set(key, s);
      }
    }

    const byIndustry: IndustryWeightDTO[] = [...industryMap.entries()]
      .map(([name, v]) => ({ name, weight: totalValue > 0 ? ((v / totalValue) * 100).toFixed(2) : '0.00' }))
      .sort((a, b) => Number(b.weight) - Number(a.weight));

    const topStocks: TopStockDTO[] = [...stockMap.entries()]
      .map(([code, s]) => ({
        stockCode: code,
        stockName: s.name,
        industry: s.industry,
        weight: totalValue > 0 ? ((s.weight / totalValue) * 100).toFixed(2) : '0.00',
        funds: [...s.funds],
      }))
      .sort((a, b) => Number(b.weight) - Number(a.weight))
      .slice(0, 10);

    return {
      asOfReportDate: reportDate,
      byIndustry,
      topStocks,
      topIndustryPct: byIndustry[0]?.weight ?? null,
      coverageNote:
        totalValue > 0
          ? `穿透覆盖率 ${(covered / totalValue * 100).toFixed(1)}%（基于季报重仓股，仅前十大披露）`
          : '暂无持仓市值，无法透视',
    };
  },
};
