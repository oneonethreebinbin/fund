<script setup lang="ts">
import { METRIC_TIP_CONTENT, type MetricTipKey } from '@/utils/metricTips';

/** 指标悬停解释气泡：包裹触发内容，按 metric 取共享文案 */
defineProps<{ metric: MetricTipKey }>();
</script>

<template>
  <el-tooltip placement="top" effect="dark" :show-after="150">
    <template #content>
      <div class="metric-tip">
        <p class="mt-title">{{ METRIC_TIP_CONTENT[metric].title }}</p>
        <p class="mt-body">{{ METRIC_TIP_CONTENT[metric].body }}</p>
        <p v-if="METRIC_TIP_CONTENT[metric].scale" class="mt-scale">{{ METRIC_TIP_CONTENT[metric].scale }}</p>
      </div>
    </template>
    <slot />
  </el-tooltip>
</template>

<style scoped>
.metric-tip { max-width: 280px; }
.mt-title { margin: 0 0 4px; font-weight: 600; font-size: 12px; }
.mt-body { margin: 0; font-size: 12px; line-height: 1.6; }
.mt-scale { margin: 4px 0 0; font-size: 12px; line-height: 1.6; opacity: 0.85; }
</style>
