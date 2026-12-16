<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus/es/components/message/index';
import { FullScreen, Refresh } from '@element-plus/icons-vue';
import { api } from '@/api';
import type { AlertDTO, DashboardDTO, HotFundListDTO, PortfolioAnalyticsDTO, PortfolioIntradayDTO, PortfolioIntradaySeriesDTO } from '@/api/types';
import { FUND_TYPE_LABEL, fmtAmountYi, fmtDate, fmtMoney, fmtNum, fmtPct, toneClass, volumeLevel } from '@/utils/format';
import { useMarketStream } from '@/composables/useMarketStream';
import SignalLamp from '@/components/SignalLamp.vue';
import MetricTip from '@/components/MetricTip.vue';
import EChart from '@/components/EChart.vue';
import { AXIS_TEXT, SPLIT_LINE, TOOLTIP, areaFill, softLine } from '@/components/chartStyles';

/**
 * 监控大屏：墙面/投影展示形态。
 * 数据与仪表盘同一管道（dashboard + analysis + alerts + 热门榜），
 * 交易时段叠加 SSE 实时推送，整页数据每 30 秒静默刷新。
 */

const loading = ref(true);
const data = ref<DashboardDTO | null>(null);
const analysis = ref<PortfolioAnalyticsDTO | null>(null);
const lampRules = ref<AlertDTO[]>([]);
const hot = ref<HotFundListDTO | null>(null);
const intradaySeries = ref<PortfolioIntradaySeriesDTO | null>(null);
/** 分时视图：空 = 本组合，否则为基金代码 */
const selectedFund = ref('');

/** 分时序列：按当前选择拉取；带选择快照防快速切换时旧响应覆盖新视图 */
async function refreshSeries() {
  const target = selectedFund.value;
  const s = await api.intradaySeries(target || undefined);
  if (selectedFund.value === target) intradaySeries.value = s;
}

const rootEl = ref<HTMLElement>();
const isFullscreen = ref(false);

async function load() {
  try {
    const [d, rules, ana, hotList] = await Promise.all([
      api.dashboard(),
      api.alerts(),
      api.analysisOverview(),
      api.hotFunds({ sort: 'm3', pageSize: 8 }),
      refreshSeries(),
    ]);
    data.value = d;
    lampRules.value = rules;
    analysis.value = ana;
    hot.value = hotList;
  } finally {
    loading.value = false;
  }
}

/* 实时推送：指数点位 + 盘中估算（3 秒一帧）。
   走独立计算属性，不改写 data.value —— 否则每帧都会让趋势图等 computed 重算并整块重绘。 */
const { snapshot: live, connected: liveConnected } = useMarketStream();

const liveIndexMap = computed(() => new Map((live.value?.indices ?? []).map((i) => [i.indexCode, i])));
const liveTradeDate = computed(() => live.value?.asOf.slice(0, 10) ?? null);

const indices = computed(() => {
  const list = data.value?.indices ?? [];
  const tradeDate = liveTradeDate.value;
  if (!tradeDate) return list;
  return list.map((ix) => {
    const q = liveIndexMap.value.get(ix.indexCode);
    return q ? { ...ix, tradeDate, close: String(q.close), changePct: String(q.changePct) } : ix;
  });
});

/** 盘中估算：优先用实时快照按持仓市值加权，没有连接时回退服务端快照 */
const intraday = computed<PortfolioIntradayDTO | null>(() => {
  const d = data.value;
  if (!d) return null;
  const s = live.value;
  if (!s) return d.intraday;
  const fundMap = new Map(s.funds.map((f) => [f.fundCode, f]));
  const funds = d.summary.positions.flatMap((p) => {
    const f = fundMap.get(p.fundCode);
    return f
      ? [{
          fundCode: p.fundCode,
          fundName: p.fundName,
          asOf: s.asOf,
          estChangePct: f.estChangePct.toFixed(4),
          coveragePct: f.coveragePct.toFixed(2),
        }]
      : [];
  });
  let weighted = 0;
  let base = 0;
  for (const p of d.summary.positions) {
    const f = fundMap.get(p.fundCode);
    const mv = Number(p.marketValue);
    if (!f || !Number.isFinite(mv) || mv <= 0) continue;
    weighted += mv * f.estChangePct;
    base += mv;
  }
  return { asOf: s.asOf, estChangePct: base > 0 ? (weighted / base).toFixed(4) : null, funds };
});

/* 30 秒静默轮询：页面隐藏时跳过 */
function poll() {
  if (document.hidden) return;
  load();
}

/* 时钟 */
const clock = ref('');
function tick() {
  clock.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
}
let clockTimer: number | undefined;
let pollTimer: number | undefined;

function onFullChange() {
  isFullscreen.value = document.fullscreenElement === rootEl.value;
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) await rootEl.value?.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    ElMessage.warning('当前浏览器不允许进入全屏');
  }
}

onMounted(() => {
  tick();
  clockTimer = window.setInterval(tick, 1000);
  load().finally(() => {
    pollTimer = window.setInterval(poll, 30000);
  });
  document.addEventListener('fullscreenchange', onFullChange);
});

onBeforeUnmount(() => {
  window.clearInterval(clockTimer);
  window.clearInterval(pollTimer);
  document.removeEventListener('fullscreenchange', onFullChange);
});

/* ---------- 态势条 ---------- */
const summary = computed(() => data.value?.summary);
const xirrPct = computed(() => analysis.value?.xirr.pct ?? null);

/* ---------- 信号灯 ---------- */
const isLit = (ruleId: number) =>
  (data.value?.recentEvents ?? []).some((ev) => ev.alertId === ruleId && ev.state === 'entered');
const enabledRules = computed(() => lampRules.value.filter((r) => r.enabled));
const litCount = computed(() => enabledRules.value.filter((r) => isLit(r.id)).length);

/* ---------- 组合走势（全部区间） ---------- */
const trendOption = computed(() => {
  const pts = data.value?.portfolioSeries.points ?? [];
  if (pts.length < 2) return null;
  return {
    grid: { left: 8, right: 12, top: 30, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...TOOLTIP, valueFormatter: (v: number) => (typeof v === 'number' ? `${v.toFixed(2)}%` : '--') },
    legend: { top: 0, right: 0, textStyle: { color: '#51607a', fontSize: 12 }, itemWidth: 16 },
    xAxis: {
      type: 'category',
      data: pts.map((p) => p.date),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, fontSize: 12, formatter: (v: number) => `${v.toFixed(0)}%` },
    },
    series: [
      {
        name: '本组合',
        type: 'line',
        data: pts.map((p) => (p.returnPct === null ? null : Number(p.returnPct))),
        showSymbol: false,
        connectNulls: true,
        lineStyle: softLine('#2e5be6'),
        itemStyle: { color: '#2e5be6' },
        areaStyle: areaFill('#2e5be6', 0.14),
      },
      {
        name: '沪深300',
        type: 'line',
        data: pts.map((p) => (p.benchmarkPct === null ? null : Number(p.benchmarkPct))),
        showSymbol: false,
        connectNulls: true,
        lineStyle: { color: '#0ea5a0', width: 2, type: 'dashed' as const },
        itemStyle: { color: '#0ea5a0' },
      },
    ],
  };
});

/* ---------- 组合分时（当日分钟级） ----------
   数据来自服务端分钟点表，随 30 秒轮询刷新；刻意不挂 SSE 帧，
   避免每 3 秒整块重绘（与上面 live 不写 data.value 同理）。 */
const fenshiName = computed(() => {
  if (!selectedFund.value) return '本组合';
  return summary.value?.positions.find((p) => p.fundCode === selectedFund.value)?.fundName ?? selectedFund.value;
});

const fenshiAsOf = computed(() => {
  const asOf = intradaySeries.value?.asOf;
  if (!asOf) return null;
  return new Date(asOf).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
});

const fenshiOption = computed(() => {
  const pts = intradaySeries.value?.points ?? [];
  if (pts.length < 2) return null;
  const portfolioData = pts.map((p) => (p.portfolioPct === null ? null : Number(p.portfolioPct)));
  const hs300Data = pts.map((p) => (p.hs300Pct === null ? null : Number(p.hs300Pct)));
  const hasHs300 = hs300Data.some((v) => v !== null);
  const zeroAxis = { min: (v: { min: number }) => Math.min(0, v.min), max: (v: { max: number }) => Math.max(0, v.max) };
  return {
    grid: { left: 8, right: 12, top: 30, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis',
      ...TOOLTIP,
      valueFormatter: (v: number) => (typeof v === 'number' ? `${v.toFixed(2)}%` : '--'),
    },
    legend: {
      top: 0, right: 0, itemWidth: 16,
      data: hasHs300 ? [fenshiName.value, '沪深300'] : [fenshiName.value],
      textStyle: { color: '#51607a', fontSize: 12 },
    },
    xAxis: {
      type: 'category',
      data: pts.map((p) => p.time),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
      boundaryGap: false,
    },
    yAxis: {
      type: 'value',
      ...zeroAxis,
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, fontSize: 12, formatter: (v: number) => `${v.toFixed(2)}%` },
    },
    series: [
      {
        name: fenshiName.value,
        type: 'line',
        data: portfolioData,
        showSymbol: false,
        connectNulls: true,
        lineStyle: softLine('#2e5be6'),
        itemStyle: { color: '#2e5be6' },
        areaStyle: areaFill('#2e5be6', 0.12),
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: '#b9c5da', type: 'dashed' as const, width: 1 },
          data: [{ yAxis: 0 }],
        },
      },
      ...(hasHs300
        ? [{
            name: '沪深300',
            type: 'line',
            data: hs300Data,
            showSymbol: false,
            connectNulls: true,
            lineStyle: { color: '#0ea5a0', width: 2, type: 'dashed' as const },
            itemStyle: { color: '#0ea5a0' },
          }]
        : []),
    ],
  };
});

function onFundChange() {
  void refreshSeries();
}

/* ---------- 持仓表现：盘中估算优先，缺省回退净值口径 ---------- */
const posRows = computed(() => {
  const estMap = new Map((intraday.value?.funds ?? []).map((f) => [f.fundCode, f]));
  return (summary.value?.positions ?? [])
    .map((p) => {
      const est = estMap.get(p.fundCode);
      const estPct = est && est.estChangePct !== null ? Number(est.estChangePct) : null;
      // dailyReturnPct 可能为 null（无净值或涨跌幅缺失）：Number(null) 是 0，
      // 不判空就会把「没有数据」显示成「0.00%」
      const navPct = p.dailyReturnPct === null ? null : Number(p.dailyReturnPct);
      const dayPct = estPct !== null ? estPct : navPct;
      return {
        fundCode: p.fundCode,
        fundName: p.fundName,
        marketValue: p.marketValue,
        dayPct: dayPct !== null && Number.isFinite(dayPct) ? dayPct : null,
        dayProfit: estPct !== null ? (Number(p.marketValue) * estPct) / 100 : p.dayProfit,
        totalReturnPct: p.totalReturnPct,
        isEst: estPct !== null,
      };
    })
    .sort((a, b) => (b.dayPct ?? -999) - (a.dayPct ?? -999));
});
</script>

<template>
  <div ref="rootEl" class="monitor" :class="{ full: isFullscreen }" v-loading="loading">
    <!-- 顶栏：时钟与全屏 -->
    <header class="mon-head">
      <div class="mon-brand">
        <h1>基金监测 · 组合态势大屏</h1>
        <span class="mon-live" :class="{ on: liveConnected }">
          <i aria-hidden="true"></i>{{ liveConnected ? '实时推送已连接' : '推送未连接 · 定时刷新中' }}
        </span>
        <span v-if="litCount > 0" class="mon-alert">{{ litCount }} 条信号已到线</span>
      </div>
      <div class="mon-tools">
        <span class="mon-fresh">净值截至 {{ fmtDate(summary?.asOfDate) }}</span>
        <span class="mon-clock num">{{ clock }}</span>
        <button class="mon-btn" type="button" title="立即刷新" @click="load">
          <el-icon :size="16"><Refresh /></el-icon>
        </button>
        <button class="mon-btn" type="button" :title="isFullscreen ? '退出全屏' : '进入全屏'" @click="toggleFullscreen">
          <el-icon :size="16"><FullScreen /></el-icon>
        </button>
      </div>
    </header>

    <template v-if="summary">
      <!-- 态势条：巨型数字 -->
      <section class="stat-strip">
        <div class="stat-cell">
          <span class="stat-label">持仓市值</span>
          <strong class="stat-num num">¥{{ fmtMoney(summary.totalValue) }}</strong>
          <span class="stat-sub">成本 ¥{{ fmtMoney(summary.totalCost) }}</span>
        </div>
        <div class="stat-cell">
          <span class="stat-label">当日盈亏（净值口径）</span>
          <strong class="stat-num num" :class="toneClass(summary.dayProfit)">{{ fmtMoney(summary.dayProfit) }}</strong>
          <span class="stat-sub">按最新净值涨跌估算</span>
        </div>
        <div class="stat-cell">
          <span class="stat-label">组合盘中估算</span>
          <strong class="stat-num num" :class="intraday?.estChangePct ? toneClass(intraday.estChangePct) : 'tone-flat'">
            {{ intraday?.estChangePct ? fmtPct(intraday.estChangePct) : '--' }}
          </strong>
          <span class="stat-sub">按季报重仓股实时行情推算</span>
        </div>
        <div class="stat-cell">
          <span class="stat-label">累计收益</span>
          <strong class="stat-num num" :class="toneClass(summary.totalReturn)">{{ fmtMoney(summary.totalReturn) }}</strong>
          <span class="stat-sub">{{ fmtPct(summary.totalReturnPct) }} · XIRR {{ xirrPct ? fmtPct(xirrPct) : '--' }}</span>
        </div>
      </section>

      <div class="mon-grid">
        <!-- 左列：走势 + 信号灯/持仓 -->
        <div class="mon-col">
          <section class="panel">
            <h2 class="panel-title">组合走势 vs 沪深300</h2>
            <EChart v-if="trendOption" :option="trendOption" :height="272" />
            <p v-else class="empty-hint">暂无足够的净值数据，添加基金并同步后生成走势</p>
          </section>
          <section class="panel">
            <div class="fenshi-head">
              <h2 class="panel-title">{{ fenshiName }}分时<span v-if="fenshiAsOf" class="fenshi-time num">截至 {{ fenshiAsOf }}</span></h2>
              <el-select
                v-model="selectedFund"
                class="fenshi-select"
                :teleported="false"
                size="small"
                aria-label="选择分时视图"
                @change="onFundChange"
              >
                <el-option label="本组合" value="" />
                <el-option
                  v-for="p in summary?.positions ?? []"
                  :key="p.fundCode"
                  :label="`${p.fundName} ${p.fundCode}`"
                  :value="p.fundCode"
                />
              </el-select>
            </div>
            <EChart v-if="fenshiOption" :option="fenshiOption" :height="236" />
            <p v-else class="empty-hint">
              {{ selectedFund ? '该基金今日暂无分时数据，交易时段内每分钟自动累积' : '今日暂无分时数据，交易时段内每分钟自动累积' }}
            </p>
          </section>
          <div class="mon-split">
            <section class="panel">
              <h2 class="panel-title">信号灯 · 盯守状态</h2>
              <div v-if="enabledRules.length" class="lamp-wall">
                <SignalLamp v-for="r in enabledRules" :key="r.id" :rule="r" :lit="isLit(r.id)" />
              </div>
              <p v-else class="empty-hint">暂无提醒规则，可在「提醒设置」中为基金添加盯守阈值</p>
            </section>
            <section class="panel">
              <h2 class="panel-title">持仓当日表现</h2>
              <ul v-if="posRows.length" class="pos-list">
                <li v-for="p in posRows" :key="p.fundCode">
                  <div class="pos-name">
                    <span class="pos-title">{{ p.fundName }}</span>
                    <span v-if="p.isEst" class="pos-est">估</span>
                  </div>
                  <span class="pos-mv num">¥{{ fmtMoney(p.marketValue) }}</span>
                  <span class="pos-pct num" :class="p.dayPct === null ? 'tone-flat' : toneClass(p.dayPct)">
                    {{ p.dayPct === null ? '--' : fmtPct(p.dayPct) }}
                  </span>
                </li>
              </ul>
              <p v-else class="empty-hint">还没有持仓，去「持仓与流水」添加交易记录</p>
            </section>
          </div>
        </div>

        <!-- 右列：指数 + 热门榜 -->
        <div class="mon-col">
          <section class="panel">
            <h2 class="panel-title">市场指数</h2>
            <ul v-if="indices.length" class="index-list">
              <li v-for="ix in indices" :key="ix.indexCode">
                <span class="ix-name">
                  {{ ix.indexName }}
                  <MetricTip v-if="ix.amount" metric="amount">
                    <span class="num ix-amount"><span class="tip-term">额</span> {{ fmtAmountYi(ix.amount) }}</span>
                  </MetricTip>
                  <MetricTip v-if="ix.turnoverRate" metric="turnover">
                    <span class="num ix-amount"><span class="tip-term">换手</span> {{ fmtNum(ix.turnoverRate, 2) }}%</span>
                  </MetricTip>
                  <MetricTip v-if="ix.amplitude" metric="amplitude">
                    <span class="num ix-amount"><span class="tip-term">振幅</span> {{ fmtNum(ix.amplitude, 2) }}%</span>
                  </MetricTip>
                </span>
                <strong class="ix-close num">{{ fmtMoney(ix.close) }}</strong>
                <span class="ix-pct num" :class="toneClass(ix.changePct)">
                  {{ fmtPct(ix.changePct) }}
                  <MetricTip v-if="volumeLevel(ix.volumeRatio)" metric="volumeRatio">
                    <em class="vol-tag num" :class="volumeLevel(ix.volumeRatio)!.cls">
                      <span class="tip-term">量比</span> {{ fmtNum(ix.volumeRatio) }}
                    </em>
                  </MetricTip>
                </span>
              </li>
            </ul>
            <p v-else class="empty-hint">指数行情加载中</p>
          </section>
          <section class="panel">
            <h2 class="panel-title">热门基金 · 近3月排行</h2>
            <ul v-if="hot?.items?.length" class="hot-list">
              <li v-for="f in hot.items" :key="f.code">
                <div class="hot-main">
                  <span class="hot-name">{{ f.name }}</span>
                  <span class="hot-type">{{ f.typeText || FUND_TYPE_LABEL[f.type] }}</span>
                </div>
                <span class="hot-pct num" :class="toneClass(f.m3Pct)">{{ fmtPct(f.m3Pct) }}</span>
                <span class="hot-sub num" :class="toneClass(f.ytdPct)">今年 {{ fmtPct(f.ytdPct) }}</span>
              </li>
            </ul>
            <p v-else class="empty-hint">热门榜暂时不可用，稍后自动重试</p>
            <p class="panel-note">数据来源：天天基金热门榜，缓存约 10 分钟</p>
          </section>
        </div>
      </div>
    </template>
    <p v-else-if="!loading" class="empty-hint page-empty">组合数据加载失败，请点击右上角刷新重试</p>
  </div>
</template>

<style scoped>
.monitor {
  padding: 18px 26px 30px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  /* 大屏自滚动：顶栏标题保持固定，不与页内标题重叠 */
  height: 100%;
  overflow-y: auto;
}

.monitor.full {
  background: var(--bg);
  overflow-y: auto;
}

/* 顶栏 */
.mon-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.mon-brand { display: flex; align-items: baseline; gap: 12px; min-width: 0; flex-wrap: wrap; }
.mon-brand h1 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.01em; }

.mon-live {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-faint);
}
.mon-live i {
  width: 8px; height: 8px; border-radius: 50%;
  background: var(--line-strong);
}
.mon-live.on { color: var(--ink-dim); }
.mon-live.on i { background: var(--down); animation: lamp-breathe 2.6s ease-in-out infinite; }

@keyframes lamp-breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.mon-alert {
  font-size: 12px;
  font-weight: 600;
  color: var(--signal-strong);
  background: var(--signal-soft);
  border-radius: 999px;
  padding: 3px 12px;
}

.mon-tools { display: flex; align-items: center; gap: 12px; }
.mon-fresh { font-size: 12px; color: var(--ink-faint); }
.mon-clock { font-size: 18px; font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }

.mon-btn {
  display: grid;
  place-items: center;
  width: 34px; height: 34px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink-dim);
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease;
}
.mon-btn:hover { background: var(--panel-2); color: var(--ink); }

/* 态势条：巨型数字 */
.stat-strip {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
}

.stat-cell {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 16px 22px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-shadow: 0 1px 2px rgba(11, 18, 32, 0.03), 0 10px 28px -18px rgba(11, 18, 32, 0.1);
}

.stat-label { font-size: 12px; color: var(--ink-dim); }
.stat-num {
  font-size: clamp(26px, 2.6vw, 40px);
  font-weight: 700;
  line-height: 1.2;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
/* 涨跌色调优先于面板默认墨色 */
.stat-num.tone-up { color: var(--up); }
.stat-num.tone-down { color: var(--down); }
.stat-sub { font-size: 12px; color: var(--ink-faint); }

/* 主体两列 */
.mon-grid {
  display: grid;
  grid-template-columns: 1.65fr 1fr;
  gap: 14px;
  align-items: start;
}

.mon-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }

.mon-split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.empty-hint { margin: 8px 0; font-size: 13px; color: var(--ink-faint); }
.page-empty { font-size: 15px; text-align: center; padding: 60px 0; }

/* 分时面板标题行：标题 + 视图切换下拉 */
.fenshi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.fenshi-select { width: 190px; flex-shrink: 0; }
.fenshi-time { margin-left: 10px; font-size: 11px; font-weight: 400; color: var(--ink-faint); letter-spacing: 0; }

@media (max-width: 768px) {
  .fenshi-head { flex-wrap: wrap; }
  .fenshi-select { width: 100%; }
}

/* 信号灯墙 */
.lamp-wall {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
}

/* 持仓表现 */
.pos-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.pos-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
}
.pos-list li + li { border-top: 1px solid var(--panel-2); }

.pos-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
.pos-title { font-size: 13px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pos-est {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--accent);
  background: var(--accent-soft);
  border-radius: 4px;
  padding: 1px 5px;
}
.pos-mv { font-size: 12px; color: var(--ink-dim); text-align: right; }
.pos-pct { font-size: 14px; font-weight: 600; text-align: right; min-width: 64px; }

/* 指数 */
.index-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.index-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: baseline;
  gap: 14px;
  padding: 12px 0;
}
.index-list li + li { border-top: 1px solid var(--panel-2); }
.ix-name { font-size: 13px; color: var(--ink-dim); }
.ix-amount { font-size: 11px; color: var(--ink-faint); margin-left: 6px; }
.ix-close { font-size: 20px; font-weight: 650; color: var(--ink); }
.ix-pct { font-size: 15px; font-weight: 600; min-width: 72px; text-align: right; }

/* 放量标签：琥珀只属于显著放量（有信号），普通放量用交互蓝，缩量用绿色降调 */
.vol-tag { font-size: 11px; font-style: normal; padding: 1px 7px; border-radius: 7px; white-space: nowrap; margin-left: 6px; vertical-align: 1px; }
.vol-high { background: var(--signal-soft); color: var(--signal-strong); font-weight: 650; }
.vol-up { background: var(--accent-soft); color: var(--accent); }
.vol-flat { color: var(--ink-dim); }
.vol-low { background: var(--down-soft); color: var(--down); }

/* 热门榜 */
.hot-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.hot-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
}
.hot-list li + li { border-top: 1px solid var(--panel-2); }
.hot-main { display: flex; flex-direction: column; min-width: 0; }
.hot-name { font-size: 13px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hot-type { font-size: 11px; color: var(--ink-faint); }
.hot-pct { font-size: 15px; font-weight: 650; text-align: right; }
.hot-sub { font-size: 12px; color: var(--ink-faint); text-align: right; }
.hot-list + .panel-note { margin-top: 10px; }

/* 大屏全屏时放宽内边距 */
.monitor.full { padding: 24px 34px 40px; }
.monitor.full .stat-num { font-size: clamp(30px, 2.8vw, 46px); }

/* 手机端：单列堆叠 */
@media (max-width: 1100px) {
  .mon-grid { grid-template-columns: 1fr; }
  .stat-strip { grid-template-columns: repeat(2, 1fr); }
}

@media (max-width: 768px) {
  .monitor { padding: 12px 12px 24px; }
  .mon-brand h1 { font-size: 17px; }
  .mon-clock { font-size: 15px; }
  .mon-fresh { display: none; }
  .stat-strip { grid-template-columns: 1fr 1fr; gap: 10px; }
  .stat-cell { padding: 12px 14px; }
  .stat-num { font-size: 22px; }
  .mon-split { grid-template-columns: 1fr; }
  .ix-close { font-size: 16px; }
}
</style>
