import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { runJob } from './runJob.js';

/** 单条通知最多尝试次数：超过后保留 failed 记录并记 error 日志，不再无限重试 */
const MAX_ATTEMPTS = 8;
/** 「已领取」租约：置 sending 时同时把下次可尝试时间推后，进程中途被杀也能在租约到期后被回收 */
const SENDING_LEASE_SEC = 300;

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
      // 上游不响应时不能把 outbox 任务一直挂住
      signal: AbortSignal.timeout(env.UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`wecom webhook HTTP ${res.status}`);
    // 企业微信在「webhook 失效 / 触发限频」时仍返回 HTTP 200，失败信息在 errcode 里；
    // 只看 res.ok 会把失败记成 sent，事件从此不再重试。
    const body = (await res.json().catch(() => null)) as { errcode?: number; errmsg?: string } | null;
    if (!body || typeof body.errcode !== 'number') {
      throw new Error('wecom webhook 响应不是预期的 JSON（缺少 errcode）');
    }
    if (body.errcode !== 0) {
      throw new Error(`wecom webhook errcode=${body.errcode} ${body.errmsg ?? ''}`.trim());
    }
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

/**
 * 可靠投递：指数退避重试；失败保留错误与下一次重试时间，不回滚已产生的告警事件。
 * 领取条件统一为「next_attempt_at 已到」：
 *   pending / failed 由插入与失败时的退避时间控制；
 *   sending 由领取时写入的租约时间控制 —— 进程在「置 sending」与「置 sent」之间被杀，
 *   5 分钟后该行会再次到期并被重试，而不是永久卡在 sending。
 */
export async function deliverOutboxJob(): Promise<{ sent: number; failed: number }> {
  const res = await runJob('deliver-outbox', async () => {
    const notifier = getNotifier();
    const due = await pool.query<{
      id: number; event_id: number; attempts: number; payload: Record<string, unknown>;
    }>(
      `SELECT o.id, o.event_id, o.attempts, e.payload
       FROM notification_outbox o JOIN alert_events e ON e.id = o.event_id
       WHERE o.status <> 'sent' AND o.attempts < $1 AND o.next_attempt_at <= now()
       ORDER BY o.next_attempt_at
       LIMIT 20`,
      [MAX_ATTEMPTS]
    );
    let sent = 0;
    let failed = 0;
    for (const item of due.rows) {
      // 原子领取：并发/重入时只有命中这一条 UPDATE 的实例才发，避免重复投递
      const claimed = await pool.query(
        `UPDATE notification_outbox
         SET status = 'sending', next_attempt_at = now() + ($2::int * interval '1 second')
         WHERE id = $1 AND status <> 'sent'
         RETURNING id`,
        [item.id, SENDING_LEASE_SEC]
      );
      if (!claimed.rows.length) continue;
      try {
        const p = item.payload as { fundCode?: string; metric?: string; value?: number; threshold?: string; metricDate?: string };
        await notifier.send(
          `[基金监测] ${p.fundCode} ${p.metric} 触发：当前 ${p.value}，阈值 ${p.threshold}（${p.metricDate}）。仅供参考，不构成投资建议。`
        );
        await pool.query(
          `UPDATE notification_outbox
           SET status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = NULL
           WHERE id = $1`,
          [item.id]
        );
        sent += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const nextDelaySec = Math.min(3600, 30 * 2 ** item.attempts);
        await pool.query(
          `UPDATE notification_outbox
           SET status = 'failed', attempts = attempts + 1, last_error = $2,
               next_attempt_at = now() + ($3::int * interval '1 second')
           WHERE id = $1`,
          [item.id, message, nextDelaySec]
        );
        failed += 1;
        if (item.attempts + 1 >= MAX_ATTEMPTS) {
          logger.error({ outboxId: item.id, eventId: item.event_id, attempts: item.attempts + 1, err: message }, '通知重试次数已达上限，停止投递');
        } else {
          logger.warn({ err, outboxId: item.id, nextDelaySec }, '通知投递失败，已安排退避重试');
        }
      }
    }
    return { result: { sent, failed }, watermark: { ranAt: new Date().toISOString() } };
  });
  return res.result ?? { sent: 0, failed: 0 };
}
