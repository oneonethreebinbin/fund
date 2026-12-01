import { onBeforeUnmount, onMounted, ref } from 'vue';
import { getToken, apiUrl } from '@/api/http';
import type { MarketSnapshotDTO } from '@/api/types';

/**
 * 行情 SSE 订阅：与后端保持一条长连接，交易时段每 3 秒收到一帧指数 + 盘中估算。
 * 断线后 5 秒重连；连续失败 MAX_RETRY 次后停止（通常是 token 过期），需刷新页面重建；
 * 组件卸载时关闭连接。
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
    retryTimer = window.setTimeout(connect, 5000);
  }

  function connect() {
    if (stopped) return;
    const token = getToken();
    if (!token) return;
    source?.close();
    source = new EventSource(apiUrl(`/api/market/stream?token=${encodeURIComponent(token)}`));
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

  onMounted(connect);

  onBeforeUnmount(() => {
    stopped = true;
    source?.close();
    if (retryTimer) window.clearTimeout(retryTimer);
  });

  return { snapshot, connected };
}
