<script setup lang="ts">
import { computed } from 'vue';
import { METRIC_LABEL, fmtPct, fmtNum } from '@/utils/format';
import type { AlertDTO } from '@/api/types';

/** 信号灯：一盏灯对应一条提醒规则，越过阈值即点亮（柔光呼吸，不刺眼） */
const props = defineProps<{
  rule: AlertDTO;
  lit: boolean;
}>();

const desc = computed(() => {
  const unit = props.rule.metric === 'nav' ? '' : '%';
  const op = props.rule.direction === 'above' ? '≥' : '≤';
  return `${METRIC_LABEL[props.rule.metric]} ${op} ${props.rule.metric === 'nav' ? fmtNum(props.rule.threshold, 4) : props.rule.threshold}${unit}`;
});
</script>

<template>
  <div class="lamp-cell" :class="{ lit }" :title="`${rule.fundName} · ${desc}`">
    <span class="lamp-dot" aria-hidden="true"></span>
    <span class="lamp-name">{{ rule.fundName }}</span>
    <span class="lamp-desc">{{ desc }}</span>
    <span class="lamp-state">{{ lit ? '已到线' : '盯守中' }}</span>
  </div>
</template>

<style scoped>
.lamp-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 14px;
  background: var(--panel-2);
  border: 1px solid transparent;
  border-radius: var(--radius);
  min-width: 0;
  transition: background 0.25s ease, border-color 0.25s ease;
}

.lamp-cell.lit {
  background: var(--signal-soft);
  border-color: rgba(245, 166, 35, 0.45);
}

.lamp-dot {
  width: 8px; height: 8px; border-radius: 50%;
  background: var(--line-strong);
  margin-bottom: 4px;
  flex-shrink: 0;
}

.lamp-cell.lit .lamp-dot {
  background: var(--signal);
  animation: lamp-breathe 2.6s ease-in-out infinite;
}

@keyframes lamp-breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

.lamp-name {
  font-size: 13px; color: var(--ink);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.lamp-desc { font-size: 12px; color: var(--ink-dim); white-space: nowrap; }
.lamp-state { font-size: 11px; color: var(--ink-faint); margin-top: 2px; }
.lamp-cell.lit .lamp-state { color: var(--signal-strong); font-weight: 600; }
</style>
