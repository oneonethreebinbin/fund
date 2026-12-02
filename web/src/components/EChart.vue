<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  LegendScrollComponent,
  MarkLineComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ComposeOption } from 'echarts/core';
import type { BarSeriesOption, LineSeriesOption, PieSeriesOption } from 'echarts/charts';
import type {
  GridComponentOption,
  LegendComponentOption,
  MarkLineComponentOption,
  TooltipComponentOption,
} from 'echarts/components';

// 按需注册本项目实际用到的图表与组件，减小打包体积
echarts.use([
  LineChart,
  BarChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  LegendScrollComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

type EChartsOption = ComposeOption<
  | LineSeriesOption
  | BarSeriesOption
  | PieSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
  | MarkLineComponentOption
>;

/** 通用 ECharts 挂载器：option 变化自动重绘 */
const props = defineProps<{
  option: Record<string, unknown>;
  height?: number;
}>();

const el = ref<HTMLDivElement>();
let chart: ReturnType<typeof echarts.init> | null = null;

function render() {
  if (!el.value) return;
  if (!chart) chart = echarts.init(el.value);
  chart.setOption({ animationDuration: 500, ...props.option } as EChartsOption, true);
}

function resize() {
  chart?.resize();
}

onMounted(() => {
  render();
  window.addEventListener('resize', resize);
});

onUnmounted(() => {
  window.removeEventListener('resize', resize);
  chart?.dispose();
  chart = null;
});

// option 由父组件的 computed 生成，引用变化即代表需要重绘。
// 不做 deep 遍历：盘中每 3 秒一帧时，deep 会把几百点的序列整棵树走一遍，纯属浪费。
watch(() => props.option, render);
</script>

<template>
  <div ref="el" :style="{ height: (height ?? 260) + 'px', width: '100%' }"></div>
</template>
