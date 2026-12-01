import { onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * 响应式断点：默认 ≤ 768px 视为手机端。
 * 用于在桌面表格与手机卡片列表之间切换，避免窄屏下的横向挤压。
 */
export function useIsMobile(breakpoint = 768) {
  const query = window.matchMedia(`(max-width: ${breakpoint}px)`);
  const isMobile = ref(query.matches);

  const onChange = (e: MediaQueryListEvent) => {
    isMobile.value = e.matches;
  };

  onMounted(() => query.addEventListener('change', onChange));
  onBeforeUnmount(() => query.removeEventListener('change', onChange));

  return isMobile;
}
