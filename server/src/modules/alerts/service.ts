import { z } from 'zod';
import { NotFoundError } from '../../lib/errors.js';
import { alertsRepository } from './repository.js';
import { pool } from '../../db/pool.js';
import type { AlertDTO, AlertEventDTO, AlertMetric } from '../../contracts/index.js';

export const createAlertSchema = z.object({
  fundCode: z.string().regex(/^\d{6}$/, '基金代码为 6 位数字'),
  metric: z.enum([
    'daily_change', 'drawdown', 'nav', 'ma_deviation', 'volatility20',
    'streak_down', 'streak_up', 'new_high', 'period_return', 'ma_cross',
  ]),
  direction: z.enum(['above', 'below']),
  threshold: z.number().nonnegative('阈值不能为负'),
});

export const METRIC_LABELS: Record<AlertMetric, string> = {
  daily_change: '单日涨跌幅',
  drawdown: '回撤幅度',
  nav: '单位净值',
  ma_deviation: '偏离60日均线',
  volatility20: '近20日波动率',
  streak_down: '连续下跌天数',
  streak_up: '连续上涨天数',
  new_high: '距历史新高',
  period_return: '近20日累计涨跌',
  ma_cross: 'MA5/MA20交叉',
};

export function toAlertDTO(row: {
  id: number; fund_code: string; fund_name: string | null; metric: AlertMetric;
  direction: string; threshold: string; enabled: boolean; rule_version: number; created_at: Date;
}): AlertDTO {
  return {
    id: row.id,
    fundCode: row.fund_code,
    fundName: row.fund_name ?? row.fund_code,
    metric: row.metric,
    direction: row.direction as AlertDTO['direction'],
    threshold: row.threshold,
    enabled: row.enabled,
    ruleVersion: row.rule_version,
    createdAt: row.created_at.toISOString(),
  };
}

export const alertsService = {
  async list(userId: number): Promise<AlertDTO[]> {
    return (await alertsRepository.listByUser(userId)).map(toAlertDTO);
  },

  async create(userId: number, input: z.infer<typeof createAlertSchema>) {
    const fund = await pool.query('SELECT 1 FROM funds WHERE code = $1 AND archived_at IS NULL', [input.fundCode]);
    if (!fund.rowCount) throw new NotFoundError(`基金 ${input.fundCode}`);
    return alertsRepository.create(userId, input.fundCode, input.metric, input.direction, String(input.threshold));
  },

  async setEnabled(userId: number, id: number, enabled: boolean) {
    const ok = await alertsRepository.setEnabled(id, userId, enabled);
    if (!ok) throw new NotFoundError(`提醒规则 #${id}`);
  },

  async remove(userId: number, id: number) {
    const ok = await alertsRepository.remove(id, userId);
    if (!ok) throw new NotFoundError(`提醒规则 #${id}`);
  },

  async listEvents(userId: number, alertId: number | null, limit: number): Promise<AlertEventDTO[]> {
    const rows = await alertsRepository.listEvents(userId, alertId, Math.min(limit, 200));
    return rows.map((r) => ({
      id: Number(r.id),
      alertId: Number(r.alert_id),
      fundCode: String(r.fund_code),
      metric: String(r.metric) as AlertEventDTO['metric'],
      metricDate: new Date(r.metric_date as string).toISOString().slice(0, 10),
      state: String(r.state) as AlertEventDTO['state'],
      payload: (r.payload ?? {}) as Record<string, unknown>,
      triggeredAt: new Date(r.triggered_at as string).toISOString(),
      deliveries: (r.deliveries ?? []) as AlertEventDTO['deliveries'],
    }));
  },
};
