<script setup lang="ts">
import { computed } from 'vue';
import type { NavItemDTO } from '@/api/types';
import EChart from './EChart.vue';
import { AXIS_TEXT, SPLIT_LINE, TOOLTIP, softLine, areaFill } from './chartStyles';

const props = defineProps<{ items: NavItemDTO[]; height?: number; thresholds?: number[] }>();

const option = computed(() => {
  const vals = props.items.map((i) => Number(i.unitNav));
  const extra = props.thresholds ?? [];
  /* 有阈值时把阈值纳入坐标范围，保证到线可见 */
  const lo = Math.min(...vals, ...extra);
  const hi = Math.max(...vals, ...extra);
  const pad = (hi - lo) * 0.08 || hi * 0.02;
  return {
    grid: { left: 8, right: 12, top: 20, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis',
      ...TOOLTIP,
      formatter: (params: unknown) => {
        const p = (params as { name: string; value: number; marker: string }[])[0];
        return `${p?.name}<br/>${p?.marker} 单位净值 <b>${(p?.value ?? 0).toFixed(4)}</b>`;
      },
    },
    xAxis: {
      type: 'category',
      data: props.items.map((i) => i.navDate),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      ...(extra.length
        ? { min: Math.max(0, lo - pad), max: hi + pad }
        : { scale: true }),
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, formatter: (v: number) => v.toFixed(2) },
    },
    series: [
      {
        type: 'line',
        data: vals,
        showSymbol: false,
        lineStyle: softLine('#2e5be6'),
        itemStyle: { color: '#2e5be6' },
        areaStyle: areaFill('#2e5be6'),
        ...(extra.length
          ? {
              markLine: {
                silent: true,
                symbol: 'none',
                animation: false,
                lineStyle: { color: '#f5a623', type: 'dashed' as const, width: 1.5 },
                label: {
                  color: '#b4740a',
                  fontFamily: 'Space Grotesk',
                  fontSize: 10,
                  formatter: (p: { value: number }) => `到线 ${p.value}`,
                },
                data: extra.map((v) => ({ yAxis: v })),
              },
            }
          : {}),
      },
    ],
  };
});
</script>

<template>
  <EChart :option="option" :height="height ?? 320" />
</template>
