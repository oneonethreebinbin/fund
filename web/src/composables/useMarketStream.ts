import { onBeforeUnmount, onMounted, ref } from 'vue';
import { getToken, apiUrl } from '@/api/http';
import { api } from '@/api';
import type { MarketSnapshotDTO } from '@/api/types';

/**
 * 行情 SSE 订阅：先经正常鉴权取一个 60s 短时效 ticket，再用它建立 EventSource，
 * 避免把长期 JWT 拼进 URL（EventSource 无法自定义 Header）。
 * 断线后 5 秒重连；连续失败 MAX_RETRY 次后停止（通常是 token 过期），需刷新页面重建。
 */
const MAX_RETRY = 5;

export function useMarketStream() {
  const snapshot = ref<MarketSnapshotDTO | null>(null);
  const connected = ref(false);

  let source: EventSource | null = null;
  let retryTimer: number | null = null;
  let stopped = false;
  let failStreak = 0;

  function scheduleRetry() {
    if (stopped) return;
    if (retryTimer) window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => void connect(), 5000);
  }

  async function connect() {
    if (stopped) return;
    if (!getToken()) return;
    source?.close();
    source = null;

    // 先取短时效 ticket（此处走 Authorization 头，正常鉴权）
    let ticket: string;
    try {
      const res = await api.streamTicket();
      ticket = res.ticket;
    } catch {
      failStreak += 1;
      if (failStreak < MAX_RETRY) scheduleRetry();
      return;
    }
    if (stopped) return;

    source = new EventSource(apiUrl(`/api/market/stream?ticket=${encodeURIComponent(ticket)}`));
    source.onopen = () => {
      connected.value = true;
      failStreak = 0;
    };
    source.addEventListener('market', (event) => {
      connected.value = true;
      failStreak = 0;
      try {
        snapshot.value = JSON.parse((event as MessageEvent).data) as MarketSnapshotDTO;
      } catch {
        /* 忽略坏帧，等待下一帧 */
      }
    });
    source.onerror = () => {
      connected.value = false;
      source?.close();
      source = null;
      failStreak += 1;
      if (failStreak < MAX_RETRY) scheduleRetry();
    };
  }

  onMounted(() => void connect());

  onBeforeUnmount(() => {
    stopped = true;
    source?.close();
    if (retryTimer) window.clearTimeout(retryTimer);
  });

  return { snapshot, connected };
}
