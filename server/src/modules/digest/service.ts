import { pool } from '../../db/pool.js';
import { holdingsService } from '../holdings/service.js';
import { computeAlertMetric, ALERT_METRIC_NAV_LIMIT } from '../../lib/alertMetrics.js';
import { METRIC_LABELS } from '../alerts/service.js';
import type { AlertMetric, DigestDTO, DigestFundMoveDTO, DigestNearItemDTO, DigestTriggeredItemDTO } from '../../contracts/index.js';

interface AlertBaseRow {
  id: number;
  fund_code: string;
  fund_name: string;
  metric: AlertMetric;
  direction: 'above' | 'below';
  threshold: string;
}

function shiftDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return new Date(d.getTime() - days * 86400000).toISOString().slice(0, 10);
}

const round = (v: number, digits = 2): string => v.toFixed(digits);

export const digestService = {
  /**
   * 盯守日报：以最新净值日为准的滚动窗口，
   * 汇总「触发了什么 / 组合这段时间怎么走 / 哪几条提醒离阈值最近」。
   * 只陈述已发生的事实，不给出任何买卖结论。
   */
  async get(userId: number, days: number): Promise<DigestDTO> {
    const summary = await holdingsService.getSummary(userId);
    const asOf = summary.asOfDate;
    const empty: DigestDTO = {
      asOfDate: asOf,
      window: { days, from: null, to: asOf },
      triggeredCount: 0,
      exitedCount: 0,
      triggered: [],
      portfolio: {
        value: summary.totalValue,
        valueChange: null,
        measuredFrom: null,
        returnPct: null,
        benchmarkPct: null,
        excessPct: null,
        topMovers: [],
      },
      near: [],
      enabledAlertCount: 0,
      dataFreshness: { fundNavAsOf: asOf, lastSyncAt: null },
    };
    if (!asOf) return empty;

    const from = shiftDays(asOf, days);

    const [eventRows, eventCounts, lastSync, alertsRes, series] = await Promise.all([
      pool.query<{
        id: number; alert_id: number; metric_date: Date; state: 'entered' | 'exited';
        payload: Record<string, unknown>; triggered_at: Date;
        fund_code: string; fund_name: string; metric: AlertMetric; direction: 'above' | 'below'; threshold: string;
      }>(
        `SELECT e.id, e.alert_id, e.metric_date, e.state, e.payload, e.triggered_at,
                a.fund_code, f.name AS fund_name, a.metric, a.direction, a.threshold::text
         FROM alert_events e
         JOIN alerts a ON a.id = e.alert_id
         JOIN funds f ON f.code = a.fund_code
         WHERE a.user_id = $1 AND e.metric_date >= $2::date AND e.metric_date <= $3::date
         ORDER BY e.triggered_at DESC
         LIMIT 20`,
        [userId, from, asOf]
      ),
      pool.query<{ state: 'entered' | 'exited'; count: string }>(
        `SELECT e.state, COUNT(*)::text AS count
         FROM alert_events e JOIN alerts a ON a.id = e.alert_id
         WHERE a.user_id = $1 AND e.metric_date >= $2::date AND e.metric_date <= $3::date
         GROUP BY e.state`,
        [userId, from, asOf]
      ),
      pool.query<{ started_at: Date }>(
        `SELECT started_at FROM job_runs WHERE job_name = 'fetch-nav' AND status = 'succeeded'
         ORDER BY started_at DESC LIMIT 1`
      ),
      pool.query<AlertBaseRow>(
        `SELECT a.id, a.fund_code, f.name AS fund_name, a.metric, a.direction, a.threshold::text
         FROM alerts a JOIN funds f ON f.code = a.fund_code
         WHERE a.user_id = $1 AND a.enabled = true
         ORDER BY a.id`,
        [userId]
      ),
      holdingsService.getPortfolioSeries(userId),
    ]);

    const triggered: DigestTriggeredItemDTO[] = eventRows.rows.map((r) => ({
      id: Number(r.id),
      alertId: Number(r.alert_id),
      fundCode: r.fund_code,
      fundName: r.fund_name,
      metric: r.metric,
      metricLabel: METRIC_LABELS[r.metric],
      metricDate: new Date(r.metric_date).toISOString().slice(0, 10),
      state: r.state,
      value:
        r.payload && r.payload.value !== undefined
          ? Number(r.payload.value).toFixed(r.metric === 'nav' ? 4 : 2)
          : null,
      threshold: r.threshold,
      direction: r.direction,
      triggeredAt: new Date(r.triggered_at).toISOString(),
    }));
    let triggeredCount = 0;
    let exitedCount = 0;
    for (const c of eventCounts.rows) {
      if (c.state === 'entered') triggeredCount = Number(c.count);
      else exitedCount = Number(c.count);
    }

    /* 组合这段时间的走势：用时间加权曲线取窗口首尾，市值变化单独给（含资金进出） */
    const points = series.points;
    const startPoint = [...points].reverse().find((p) => p.date <= from) ?? points[0] ?? null;
    const endPoint = points[points.length - 1] ?? null;
    let returnPct: number | null = null;
    let benchmarkPct: number | null = null;
    if (startPoint && endPoint && startPoint.returnPct !== null && endPoint.returnPct !== null) {
      const s = 1 + Number(startPoint.returnPct) / 100;
      const e = 1 + Number(endPoint.returnPct) / 100;
      if (s > 0) returnPct = (e / s - 1) * 100;
    }
    if (
      startPoint &&
      endPoint &&
      startPoint.benchmarkPct !== null &&
      endPoint.benchmarkPct !== null
    ) {
      const s = 1 + Number(startPoint.benchmarkPct) / 100;
      const e = 1 + Number(endPoint.benchmarkPct) / 100;
      if (s > 0) benchmarkPct = (e / s - 1) * 100;
    }
    const valueChange =
      startPoint && endPoint ? Number(endPoint.value) - Number(startPoint.value) : null;

    /* 每只持仓基金在窗口内的净值变化，折算成金额 */
    const codes = summary.positions.map((p) => p.fundCode);
    let topMovers: DigestFundMoveDTO[] = [];
    if (codes.length) {
      const navRes = await pool.query<{ fund_code: string; nav_date: Date; unit_nav: string }>(
        `SELECT fund_code, nav_date, unit_nav::text FROM fund_nav
         WHERE fund_code = ANY($1) AND nav_date >= $2::date AND nav_date <= $3::date
         ORDER BY fund_code, nav_date`,
        [codes, from, asOf]
      );
      const firstNav = new Map<string, number>();
      const lastNav = new Map<string, number>();
      for (const r of navRes.rows) {
        const code = r.fund_code;
        if (!firstNav.has(code)) firstNav.set(code, Number(r.unit_nav));
        lastNav.set(code, Number(r.unit_nav));
      }
      const moves: DigestFundMoveDTO[] = [];
      for (const pos of summary.positions) {
        const a = firstNav.get(pos.fundCode);
        const b = lastNav.get(pos.fundCode);
        if (a === undefined || b === undefined || a <= 0) continue;
        const shares = Number(pos.shares);
        moves.push({
          fundCode: pos.fundCode,
          fundName: pos.fundName,
          startNav: a.toFixed(4),
          endNav: b.toFixed(4),
          changePct: ((b / a - 1) * 100).toFixed(2),
          amount: (shares * (b - a)).toFixed(2),
        });
      }
      topMovers = moves.sort((x, y) => Math.abs(Number(y.amount)) - Math.abs(Number(x.amount))).slice(0, 5);
    }

    /* 距离阈值最近的提醒：按当前指标值与阈值的相对距离排序 */
    const navCache = new Map<string, { nav_date: Date; unit_nav: string; daily_return: string | null }[]>();
    const near: DigestNearItemDTO[] = [];
    for (const alert of alertsRes.rows) {
      let navs = navCache.get(alert.fund_code);
      if (!navs) {
        const res = await pool.query<{ nav_date: Date; unit_nav: string; daily_return: string | null }>(
          `SELECT nav_date, unit_nav::text, daily_return::text FROM fund_nav
           WHERE fund_code = $1 ORDER BY nav_date DESC LIMIT $2`,
          [alert.fund_code, ALERT_METRIC_NAV_LIMIT]
        );
        navs = res.rows;
        navCache.set(alert.fund_code, navs);
      }
      if (!navs.length) continue;
      const value = computeAlertMetric(navs, alert.metric);
      if (value === null || !Number.isFinite(value)) continue;
      const threshold = Number(alert.threshold);
      const distance = alert.direction === 'above' ? threshold - value : value - threshold;
      // 只统计还没越线的规则：已经越线的那条已经触发过，应出现在「触发记录」里
      if (distance <= 0) continue;
      const base = Math.abs(threshold) > 0 ? Math.abs(threshold) : Math.abs(value);
      near.push({
        alertId: Number(alert.id),
        fundCode: alert.fund_code,
        fundName: alert.fund_name,
        metric: alert.metric,
        metricLabel: METRIC_LABELS[alert.metric],
        direction: alert.direction,
        threshold: alert.threshold,
        currentValue: value.toFixed(alert.metric === 'nav' ? 4 : 2),
        distance: distance.toFixed(alert.metric === 'nav' ? 4 : 2),
        distancePct: base > 0 ? ((distance / base) * 100).toFixed(2) : '0.00',
        metricDate: new Date(navs[0]!.nav_date).toISOString().slice(0, 10),
      });
    }
    near.sort((a, b) => Number(a.distancePct) - Number(b.distancePct));

    return {
      asOfDate: asOf,
      window: { days, from, to: asOf },
      triggeredCount,
      exitedCount,
      triggered,
      portfolio: {
        value: summary.totalValue,
        valueChange: valueChange === null ? null : round(valueChange),
        measuredFrom: startPoint?.date ?? null,
        returnPct: returnPct === null ? null : round(returnPct),
        benchmarkPct: benchmarkPct === null ? null : round(benchmarkPct),
        excessPct:
          returnPct !== null && benchmarkPct !== null ? round(returnPct - benchmarkPct) : null,
        topMovers,
      },
      near: near.slice(0, 3),
      enabledAlertCount: alertsRes.rows.length,
      dataFreshness: {
        fundNavAsOf: asOf,
        lastSyncAt: lastSync.rows[0] ? new Date(lastSync.rows[0].started_at).toISOString() : null,
      },
    };
  },
};
