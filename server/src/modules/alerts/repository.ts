import { pool } from '../../db/pool.js';
import type { AlertMetric, AlertDirection } from '../../contracts/index.js';

export interface AlertRow {
  id: number;
  user_id: number;
  fund_code: string;
  fund_name: string;
  metric: AlertMetric;
  direction: AlertDirection;
  threshold: string;
  enabled: boolean;
  rule_version: number;
  created_at: Date;
}

export const alertsRepository = {
  async listByUser(userId: number): Promise<AlertRow[]> {
    const { rows } = await pool.query<AlertRow>(
      `SELECT a.*, f.name AS fund_name FROM alerts a JOIN funds f ON f.code = a.fund_code
       WHERE a.user_id = $1 ORDER BY a.created_at DESC`,
      [userId]
    );
    return rows;
  },

  async getById(id: number): Promise<AlertRow | null> {
    const { rows } = await pool.query<AlertRow>(
      'SELECT a.*, f.name AS fund_name FROM alerts a JOIN funds f ON f.code = a.fund_code WHERE a.id = $1',
      [id]
    );
    return rows[0] ?? null;
  },

  async listEnabled(): Promise<AlertRow[]> {
    const { rows } = await pool.query<AlertRow>(
      'SELECT a.*, NULL::varchar AS fund_name FROM alerts a WHERE a.enabled = true'
    );
    return rows;
  },

  async create(userId: number, fundCode: string, metric: AlertMetric, direction: AlertDirection, threshold: string): Promise<{ id: number }> {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO alerts (user_id, fund_code, metric, direction, threshold)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, fundCode, metric, direction, threshold]
    );
    return { id: rows[0]!.id };
  },

  async setEnabled(id: number, userId: number, enabled: boolean): Promise<boolean> {
    const { rowCount } = await pool.query('UPDATE alerts SET enabled = $1 WHERE id = $2 AND user_id = $3', [enabled, id, userId]);
    return (rowCount ?? 0) > 0;
  },

  async remove(id: number, userId: number): Promise<boolean> {
    const { rowCount } = await pool.query('DELETE FROM alerts WHERE id = $1 AND user_id = $2', [id, userId]);
    return (rowCount ?? 0) > 0;
  },

  async listEvents(userId: number, alertId: number | null, limit: number): Promise<Record<string, unknown>[]> {
    const { rows } = await pool.query(
      `SELECT e.id, e.alert_id, a.fund_code, a.metric, e.metric_date, e.state, e.payload, e.triggered_at,
              COALESCE(json_agg(json_build_object('channel', o.channel, 'status', o.status, 'attempts', o.attempts))
                       FILTER (WHERE o.id IS NOT NULL), '[]') AS deliveries
       FROM alert_events e
       JOIN alerts a ON a.id = e.alert_id
       LEFT JOIN notification_outbox o ON o.event_id = e.id
       WHERE a.user_id = $1 AND ($2::BIGINT IS NULL OR e.alert_id = $2::BIGINT)
       GROUP BY e.id, a.fund_code, a.metric
       ORDER BY e.triggered_at DESC
       LIMIT $3`,
      [userId, alertId, limit]
    );
    return rows;
  },

  async getLastEventState(alertId: number): Promise<'entered' | 'exited' | null> {
    const { rows } = await pool.query<{ state: 'entered' | 'exited' }>(
      'SELECT state FROM alert_events WHERE alert_id = $1 ORDER BY triggered_at DESC LIMIT 1',
      [alertId]
    );
    return rows[0]?.state ?? null;
  },
};
