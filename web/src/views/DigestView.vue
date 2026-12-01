<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '@/api';
import type { DigestDTO } from '@/api/types';
import { fmtMoney, fmtPct, fmtDate, fmtDateTime, toneClass, DIRECTION_LABEL } from '@/utils/format';
import DataCards from '@/components/DataCards.vue';
import { useIsMobile } from '@/composables/useIsMobile';

const loading = ref(true);
const isMobile = useIsMobile();
const days = ref(7);
const data = ref<DigestDTO | null>(null);

const dayOptions = [
  { label: '近 7 天', value: 7 },
  { label: '近 14 天', value: 14 },
  { label: '近 30 天', value: 30 },
];

async function load() {
  loading.value = true;
  try {
    data.value = await api.digest(days.value);
  } finally {
    loading.value = false;
  }
}

const windowText = computed(() => {
  const w = data.value?.window;
  if (!w?.from || !w.to) return '暂无可统计的净值区间';
  return `${fmtDate(w.from)} → ${fmtDate(w.to)}（${w.days} 天）`;
});

const portfolio = computed(() => data.value?.portfolio ?? null);

const stats = computed(() => {
  const d = data.value;
  const p = portfolio.value;
  return [
    { label: '触发信号', value: String(d?.triggeredCount ?? 0), sub: `窗口内新增亮灯 ${d?.triggeredCount ?? 0} 条`, tone: '' },
    { label: '回到线内', value: String(d?.exitedCount ?? 0), sub: '触发后重新回到阈值以内', tone: '' },
    { label: '组合区间收益', value: fmtPct(p?.returnPct ?? null), sub: `${fmtDate(p?.measuredFrom ?? null)} 起时间加权`, tone: toneClass(p?.returnPct ?? null) },
    {
      label: '对照沪深300',
      value: fmtPct(p?.excessPct ?? null),
      sub: `同期沪深300 ${fmtPct(p?.benchmarkPct ?? null)}`,
      tone: toneClass(p?.excessPct ?? null),
    },
  ];
});

function nearBarPct(distancePct: string): number {
  const v = Number(distancePct);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, 100 - v));
}

function thresholdText(item: { metric: string; threshold: string; direction: string }): string {
  const unit = item.metric === 'nav' ? '' : '%';
  const v = item.metric === 'nav' ? Number(item.threshold).toFixed(4) : Number(item.threshold).toFixed(2);
  return `${DIRECTION_LABEL[item.direction]} ${v}${unit}`;
}

watch(days, load);
onMounted(load);
</script>

<template>
  <div class="page" v-loading="loading">
    <div class="page-head">
      <div>
        <h2 class="page-title">盯守日报</h2>
        <p class="page-sub">这段窗口里亮了什么灯、组合怎么走、哪几条提醒离阈值最近 —— 只陈述事实，不构成投资建议</p>
      </div>
      <el-radio-group v-model="days" size="default">
        <el-radio-button v-for="o in dayOptions" :key="o.value" :value="o.value">{{ o.label }}</el-radio-button>
      </el-radio-group>
    </div>

    <div class="meta">
      <span>数据截至 <b class="num">{{ fmtDate(data?.asOfDate ?? null) }}</b>（最新已验证净值日）</span>
      <span class="dot" aria-hidden="true">·</span>
      <span>窗口 <span class="num">{{ windowText }}</span></span>
      <span class="dot" aria-hidden="true">·</span>
      <span>启用中的提醒 <b class="num">{{ data?.enabledAlertCount ?? 0 }}</b> 条</span>
    </div>

    <section class="strip">
      <div v-for="s in stats" :key="s.label" class="stat">
        <span class="stat-label">{{ s.label }}</span>
        <span class="stat-value num" :class="s.tone">{{ s.value }}</span>
        <span class="stat-sub">{{ s.sub }}</span>
      </div>
    </section>

    <section class="panel">
      <h3 class="panel-title">窗口内触发的信号</h3>
      <el-table v-if="!isMobile && data?.triggered.length" :data="data.triggered" size="small">
        <el-table-column label="触发时间" width="180">
          <template #default="{ row }"><span class="num dim">{{ fmtDateTime(row.triggeredAt) }}</span></template>
        </el-table-column>
        <el-table-column label="基金" min-width="190">
          <template #default="{ row }">
            {{ row.fundName }}<span class="num dim">（{{ row.fundCode }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="盯的指标" width="130">
          <template #default="{ row }">{{ row.metricLabel }}</template>
        </el-table-column>
        <el-table-column label="事件" width="96">
          <template #default="{ row }">
            <el-tag :type="row.state === 'entered' ? 'warning' : 'success'" effect="plain" size="small" disable-transitions>
              {{ row.state === 'entered' ? '到线' : '回线内' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="当时值 / 阈值" min-width="150">
          <template #default="{ row }">
            <span class="num">{{ row.value ?? '--' }} / {{ thresholdText(row as DigestDTO['triggered'][number]) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="数据日" width="120">
          <template #default="{ row }"><span class="num dim">{{ fmtDate(row.metricDate) }}</span></template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && data?.triggered.length"
        :items="data.triggered"
        row-key="id"
        :primary="(r) => r.fundName"
        :secondary="(r) => `${r.fundCode} · ${r.metricLabel}`"
        :fields="[
          { label: '触发时间', value: (r) => fmtDateTime(r.triggeredAt) },
          { label: '当时值 / 阈值', value: (r) => `${r.value ?? '--'} / ${thresholdText(r)}` },
          { label: '数据日', value: (r) => fmtDate(r.metricDate), full: true },
        ]"
      >
        <template #badge="{ row }">
          <el-tag :type="row.state === 'entered' ? 'warning' : 'success'" effect="plain" size="small" disable-transitions>
            {{ row.state === 'entered' ? '到线' : '回线内' }}
          </el-tag>
        </template>
      </DataCards>
      <p v-else class="panel-note">这段时间没有触发记录。灯不亮，就说明没有越过你设的线。</p>
    </section>

    <div class="cols">
      <section class="panel">
        <h3 class="panel-title">组合在这段时间的变化</h3>
        <div class="kv">
          <div class="kv-item">
            <span class="kv-label">当前市值</span>
            <span class="kv-value num">{{ fmtMoney(portfolio?.value ?? null) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">市值变化（含资金进出）</span>
            <span class="kv-value num" :class="toneClass(portfolio?.valueChange ?? null)">
              {{ fmtMoney(portfolio?.valueChange ?? null) }}
            </span>
          </div>
          <div class="kv-item">
            <span class="kv-label">时间加权收益</span>
            <span class="kv-value num" :class="toneClass(portfolio?.returnPct ?? null)">
              {{ fmtPct(portfolio?.returnPct ?? null) }}
            </span>
          </div>
          <div class="kv-item">
            <span class="kv-label">相对沪深300</span>
            <span class="kv-value num" :class="toneClass(portfolio?.excessPct ?? null)">
              {{ fmtPct(portfolio?.excessPct ?? null) }}
            </span>
          </div>
        </div>
        <p class="panel-note">
          时间加权收益剔除申购赎回的时点影响；市值变化会包含期间的资金进出，两者不用来互相印证。
        </p>
      </section>

      <section class="panel">
        <h3 class="panel-title">持仓里动得最多的几只</h3>
        <el-table v-if="!isMobile && portfolio?.topMovers.length" :data="portfolio.topMovers" size="small">
          <el-table-column label="基金" min-width="170">
            <template #default="{ row }">{{ row.fundName }}</template>
          </el-table-column>
          <el-table-column label="净值变化" width="100" align="right">
            <template #default="{ row }">
              <span class="num" :class="toneClass(row.changePct)">{{ fmtPct(row.changePct) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="价格损益" width="110" align="right">
            <template #default="{ row }">
              <span class="num" :class="toneClass(row.amount)">{{ fmtMoney(row.amount) }}</span>
            </template>
          </el-table-column>
        </el-table>
        <DataCards
          v-else-if="isMobile && portfolio?.topMovers.length"
          :items="portfolio.topMovers"
          row-key="fundCode"
          :primary="(r) => r.fundName"
          :secondary="(r) => r.fundCode"
          :fields="[
            { label: '净值变化', value: (r) => fmtPct(r.changePct), tone: (r) => toneClass(r.changePct) },
            { label: '价格损益', value: (r) => fmtMoney(r.amount), tone: (r) => toneClass(r.amount) },
          ]"
        />
        <p v-else class="panel-note">暂无可比对的净值序列。</p>
      </section>
    </div>

    <section class="panel">
      <h3 class="panel-title">离阈值最近的提醒</h3>
      <div v-if="data?.near.length" class="near-list">
        <div v-for="item in data.near" :key="item.alertId" class="near">
          <div class="near-head">
            <span class="near-fund">{{ item.fundName }}<span class="num dim">（{{ item.fundCode }}）</span></span>
            <span class="near-metric">{{ item.metricLabel }} · {{ thresholdText(item) }}</span>
          </div>
          <div class="near-bar">
            <span class="near-fill" :style="{ width: `${nearBarPct(item.distancePct)}%` }"></span>
          </div>
          <div class="near-foot">
            <span class="num">当前 {{ item.currentValue }}</span>
            <span class="num dim">还差 {{ item.distance }}{{ item.metric === 'nav' ? '' : '%' }}（相对阈值 {{ item.distancePct }}%）</span>
            <span class="num dim">数据日 {{ fmtDate(item.metricDate) }}</span>
          </div>
        </div>
      </div>
      <p v-else class="panel-note">没有「还没越线但已经接近」的提醒。可以到提醒设置里把阈值收得紧一些。</p>
    </section>
  </div>
</template>

<style scoped>
.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: -6px 0 16px;
  font-size: 12px;
  color: var(--ink-dim);
}
.meta b { color: var(--ink); }
.dot { color: var(--ink-faint); }

.strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 16px;
}

.stat {
  background: var(--panel);
  border-radius: var(--radius);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.stat-label { font-size: 12px; color: var(--ink-dim); }
.stat-value { font-size: 26px; font-weight: 650; line-height: 1.25; }
.stat-sub { font-size: 12px; color: var(--ink-faint); }

.panel { margin-bottom: 16px; }
.dim { color: var(--ink-dim); }

.cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
}

.kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.kv-item {
  background: var(--panel-2);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.kv-label { font-size: 12px; color: var(--ink-dim); }
.kv-value { font-size: 20px; font-weight: 650; }

.near-list { display: flex; flex-direction: column; gap: 18px; }
.near-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  margin-bottom: 8px;
}
.near-fund { font-weight: 600; }
.near-metric { color: var(--ink-dim); }

.near-bar {
  height: 6px;
  border-radius: 3px;
  background: var(--panel-2);
  overflow: hidden;
}
.near-fill {
  display: block;
  height: 100%;
  background: var(--signal);
  border-radius: 3px;
  transition: width 0.4s ease;
}
.near-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 8px;
  font-size: 12px;
}

@media (max-width: 1100px) {
  .strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cols { grid-template-columns: minmax(0, 1fr); }
}

@media (max-width: 768px) {
  .strip { gap: 10px; margin-bottom: 12px; }
  .stat { padding: 13px 12px; }
  .stat-value { font-size: 19px; }
  .meta { font-size: 11px; gap: 4px 8px; margin: 0 0 12px; }
  .kv { gap: 10px; }
  .kv-value { font-size: 17px; }
  .near-head { flex-direction: column; gap: 2px; margin-bottom: 6px; }
  .near-foot { gap: 6px 12px; }
  .panel { margin-bottom: 14px; }
  .cols { gap: 12px; }
}
</style>
