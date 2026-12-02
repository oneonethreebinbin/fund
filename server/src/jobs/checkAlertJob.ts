import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { runJob } from './runJob.js';
import { computeAlertMetric, ALERT_METRIC_NAV_LIMIT } from '../lib/alertMetrics.js';
import type { AlertMetric } from '../contracts/index.js';
import type { PoolClient } from '../db/pool.js';

interface AlertRule {
  id: number;
  fund_code: string;
  metric: AlertMetric;
  direction: 'above' | 'below';
  threshold: string;
  rule_version: number;
}

function isHit(direction: 'above' | 'below', value: number, threshold: number): boolean {
  return direction === 'above' ? value >= threshold : value <= threshold;
}

/**
 * 告警检查：读启用规则 → 用同一 asOfDate 的已验证数据计算指标 → 与上次状态比较 →
 * 状态从未命中变为命中时，在同一个事务里写 alert_events + notification_outbox。
 * 去重键：alertId + metricDate + entered + ruleVersion（定义的是「阈值穿越」）。
 */
export async function checkAlertJob(): Promise<{ checked: number; triggered: number }> {
  const res = await runJob('check-alerts', async (client: PoolClient) => {
    const rules = await client.query<AlertRule>(
      `SELECT id, fund_code, metric, direction, threshold::text, rule_version FROM alerts WHERE enabled = true`
    );
    /* 同一只基金往往挂着多条规则，这里按基金缓存一次净值序列：
       既避免 N+1 查询，也让所有规则用完全相同的 asOfDate 计算。 */
    type NavRow = { nav_date: Date; unit_nav: string; daily_return: string | null };
    const navCache = new Map<string, NavRow[]>();
    const loadNavs = async (fundCode: string): Promise<NavRow[]> => {
      const hit = navCache.get(fundCode);
      if (hit) return hit;
      const qres = await client.query<NavRow>(
        `SELECT nav_date, unit_nav::text, daily_return::text FROM fund_nav
         WHERE fund_code = $1 ORDER BY nav_date DESC LIMIT $2`,
        [fundCode, ALERT_METRIC_NAV_LIMIT]
      );
      navCache.set(fundCode, qres.rows);
      return qres.rows;
    };
    let triggered = 0;
    for (const rule of rules.rows) {
      // 取该基金全部入库历史（回撤/新高需要完整序列，见 ALERT_METRIC_NAV_LIMIT）
      const navs = await loadNavs(rule.fund_code);
      if (!navs.length) continue;
      const latest = navs[0]!;
      const metricDate = latest.nav_date.toISOString().slice(0, 10);

      const value = computeAlertMetric(navs, rule.metric);
      if (value === null || !Number.isFinite(value)) continue;

      const threshold = Number(rule.threshold);
      const hit = isHit(rule.direction, value, threshold);
      const last = await client.query<{ state: 'entered' | 'exited' }>(
        `SELECT state FROM alert_events WHERE alert_id = $1 ORDER BY triggered_at DESC LIMIT 1`,
        [rule.id]
      );
      const lastState = last.rows[0]?.state ?? null;
      const wasHit = lastState === 'entered';

      if (hit && !wasHit) {
        const dedupeKey = `${rule.id}:${metricDate}:entered:v${rule.rule_version}`;
        await client.query('BEGIN');
        try {
          const ev = await client.query<{ id: number }>(
            `INSERT INTO alert_events (alert_id, metric_date, state, dedupe_key, payload)
             VALUES ($1, $2, 'entered', $3, $4)
             ON CONFLICT (dedupe_key) DO NOTHING
             RETURNING id`,
            [rule.id, metricDate, dedupeKey, JSON.stringify({ value, threshold: rule.threshold, direction: rule.direction, metric: rule.metric, fundCode: rule.fund_code })]
          );
          if (ev.rows.length) {
            await client.query(
              `INSERT INTO notification_outbox (event_id, channel) VALUES ($1, $2) ON CONFLICT (event_id, channel) DO NOTHING`,
              [ev.rows[0]!.id, env.WECOM_WEBHOOK_URL ? 'wecom' : 'in-app']
            );
            triggered += 1;
          }
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } else if (!hit && wasHit) {
        const dedupeKey = `${rule.id}:${metricDate}:exited:v${rule.rule_version}`;
        await client.query(
          `INSERT INTO alert_events (alert_id, metric_date, state, dedupe_key, payload)
           VALUES ($1, $2, 'exited', $3, $4)
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [rule.id, metricDate, dedupeKey, JSON.stringify({ value, threshold: rule.threshold, metric: rule.metric, fundCode: rule.fund_code })]
        );
      }
    }
    return { result: { checked: rules.rows.length, triggered }, watermark: { ranAt: new Date().toISOString() } };
  });
  return res.result ?? { checked: 0, triggered: 0 };
}
