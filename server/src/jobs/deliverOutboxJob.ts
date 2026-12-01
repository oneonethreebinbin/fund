import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { runJob } from './runJob.js';

/** Notifier 抽象：换渠道只新增实现，不碰业务 */
export interface Notifier {
  send(message: string): Promise<void>;
  channel: string;
}

class WecomNotifier implements Notifier {
  channel = 'wecom';
  async send(message: string): Promise<void> {
    const res = await fetch(env.WECOM_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: message } }),
    });
    if (!res.ok) throw new Error(`wecom webhook HTTP ${res.status}`);
  }
}

class InAppNotifier implements Notifier {
  channel = 'in-app';
  async send(_message: string): Promise<void> {
    // 未配置外部渠道时仅站内记录（事件与投递状态可见），视为已投递
  }
}

export function getNotifier(): Notifier {
  return env.WECOM_WEBHOOK_URL ? new WecomNotifier() : new InAppNotifier();
}

/** 可靠投递：指数退避重试；失败保留错误与下一次重试时间，不回滚已产生的告警事件 */
export async function deliverOutboxJob(): Promise<{ sent: number; failed: number }> {
  const res = await runJob('deliver-outbox', async () => {
    const notifier = getNotifier();
    const due = await pool.query<{
      id: number; event_id: number; attempts: number; payload: Record<string, unknown>;
    }>(
      `SELECT o.id, o.event_id, o.attempts, e.payload
       FROM notification_outbox o JOIN alert_events e ON e.id = o.event_id
       WHERE o.status IN ('pending', 'failed') AND o.next_attempt_at <= now()
       ORDER BY o.next_attempt_at
       LIMIT 20`
    );
    let sent = 0;
    let failed = 0;
    for (const item of due.rows) {
      await pool.query(`UPDATE notification_outbox SET status = 'sending' WHERE id = $1`, [item.id]);
      try {
        const p = item.payload as { fundCode?: string; metric?: string; value?: number; threshold?: string; metricDate?: string };
        await notifier.send(
          `[基金监测] ${p.fundCode} ${p.metric} 触发：当前 ${p.value}，阈值 ${p.threshold}（${p.metricDate}）。仅供参考，不构成投资建议。`
        );
        await pool.query(`UPDATE notification_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = $1`, [item.id]);
        sent += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const nextDelaySec = Math.min(3600, 30 * 2 ** item.attempts);
        await pool.query(
          `UPDATE notification_outbox SET status = 'failed', attempts = attempts + 1, last_error = $2,
             next_attempt_at = now() + ($3 || ' seconds')::interval WHERE id = $1`,
          [item.id, message, String(nextDelaySec)]
        );
        failed += 1;
        logger.warn({ err, outboxId: item.id }, '通知投递失败，已安排退避重试');
      }
    }
    return { result: { sent, failed }, watermark: { ranAt: new Date().toISOString() } };
  });
  return res.result ?? { sent: 0, failed: 0 };
}
