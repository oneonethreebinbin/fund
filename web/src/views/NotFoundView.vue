<script setup lang="ts">
import { useRouter } from 'vue-router';

const router = useRouter();
</script>

<template>
  <div class="page nf">
    <div class="nf-body">
      <div class="nf-lamp" aria-hidden="true"></div>
      <h1 class="nf-title">这里没有信号</h1>
      <p class="nf-desc">你访问的页面不存在或已被移除。灯都没亮，说明它确实不在。</p>
      <el-button type="primary" @click="router.replace({ name: 'dashboard' })">回仪表盘</el-button>
    </div>
  </div>
</template>

<style scoped>
.nf { min-height: 60vh; display: grid; place-items: center; }
.nf-body { text-align: center; }
.nf-lamp {
  width: 16px; height: 16px; border-radius: 50%;
  background: var(--ink-faint);
  margin: 0 auto 20px;
}
.nf-title { margin: 0 0 8px; font-size: 26px; font-weight: 700; }
.nf-desc { margin: 0 0 24px; color: var(--ink-dim); font-size: 14px; }
</style>
