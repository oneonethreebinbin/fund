<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/api';
import type {
  AlertDTO, AlertEventDTO, AnalyticsDTO, BenchmarkSeriesDTO, DcaPlanDTO, FundDTO, FundEstimateDTO,
  FundHoldingsDTO, FundHoldingsHistoryDTO, MarketSnapshotDTO, NavHistoryDTO, PositionItemDTO,
} from '@/api/types';
import { fmtPct, fmtDate, fmtDateTime, fmtMoney, toneClass, FUND_TYPE_LABEL, METRIC_LABEL } from '@/utils/format';
import { useMarketStream } from '@/composables/useMarketStream';
import NavChart from '@/components/NavChart.vue';
import EChart from '@/components/EChart.vue';
import { useIsMobile } from '@/composables/useIsMobile';
import { AXIS_TEXT, SPLIT_LINE, TOOLTIP, softLine, areaFill } from '@/components/chartStyles';

const route = useRoute();
const isMobile = useIsMobile();
const code = computed(() => String(route.params.code));

const loading = ref(true);
const fund = ref<FundDTO | null>(null);
const nav = ref<NavHistoryDTO | null>(null);
const analytics = ref<AnalyticsDTO | null>(null);
const holdings = ref<FundHoldingsDTO | null>(null);
const holdingsHistory = ref<FundHoldingsHistoryDTO | null>(null);
const benchSeries = ref<BenchmarkSeriesDTO | null>(null);
const estimate = ref<FundEstimateDTO | null>(null);
/* 该基金「净值水位」类提醒的阈值，画在走势图上：到线一眼可见 */
const navThresholds = ref<number[]>([]);
/* 我的维度：该基金的持仓、提醒规则、触发记录与定投计划 */
const myPosition = ref<PositionItemDTO | null>(null);
const myAlerts = ref<AlertDTO[]>([]);
const myEvents = ref<AlertEventDTO[]>([]);
const myDcaPlans = ref<DcaPlanDTO[]>([]);

type Period = '1m' | '3m' | '1y' | '3y';
const period = ref<Period>('1y');
const periodOptions = [
  { label: '近 1 月', value: '1m' },
  { label: '近 3 月', value: '3m' },
  { label: '近 1 年', value: '1y' },
  { label: '近 3 年', value: '3y' },
] as const;

async function load() {
  loading.value = true;
  try {
    const [funds, navData, ana, hold, bench, alerts, est, hist, summary, plans, events] = await Promise.all([
      api.funds(),
      api.nav(code.value, undefined, undefined, 1300),
      api.analytics(code.value, period.value),
      api.fundHoldings(code.value),
      api.benchmarkSeries(code.value, period.value),
      api.alerts(),
      api.fundEstimate(code.value),
      api.fundHoldingsHistory(code.value),
      api.holdingsSummary(),
      api.dcaPlans(),
      api.alertEvents(100),
    ]);
    fund.value = funds.find((f) => f.code === code.value) ?? null;
    nav.value = navData;
    analytics.value = ana;
    holdings.value = hold;
    benchSeries.value = bench;
    estimate.value = est;
    holdingsHistory.value = hist;
    applyLiveEstimate(live.value);
    myPosition.value = summary.positions.find((p) => p.fundCode === code.value) ?? null;
    myAlerts.value = alerts.filter((a) => a.fundCode === code.value);
    myEvents.value = events.filter((e) => e.fundCode === code.value).slice(0, 8);
    myDcaPlans.value = plans.filter((p) => p.fundCode === code.value);
    navThresholds.value = alerts
      .filter((a) => a.fundCode === code.value && a.metric === 'nav' && a.enabled)
      .map((a) => Number(a.threshold));
  } finally {
    loading.value = false;
  }
}

watch(period, async () => {
  analytics.value = await api.analytics(code.value, period.value);
  benchSeries.value = await api.benchmarkSeries(code.value, period.value);
});
watch(code, () => load());

/* 实时推送：盘中估算随 SSE 更新，不重载整页 */
const { snapshot: live, connected: liveConnected } = useMarketStream();
function applyLiveEstimate(s: MarketSnapshotDTO | null) {
  if (!s) return;
  const f = s.funds.find((item) => item.fundCode === code.value);
  if (!f) return;
  estimate.value = {
    fundCode: code.value,
    asOf: s.asOf,
    estChangePct: f.estChangePct.toFixed(4),
    coveragePct: f.coveragePct.toFixed(2),
  };
}
watch(live, applyLiveEstimate);

/* 基金 vs 基准对比图（首日归一化 = 1.0） */
const compareOption = computed(() => {
  const items = benchSeries.value?.items ?? [];
  if (!items.length) return null;
  return {
    color: ['#2e5be6', '#0ea5a0'],
    grid: { left: 8, right: 12, top: 26, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...TOOLTIP, valueFormatter: (v: number) => (v ? v.toFixed(4) : '--') },
    legend: { top: 0, right: 0, textStyle: { color: '#51607a', fontSize: 11 }, itemWidth: 14 },
    xAxis: {
      type: 'category',
      data: items.map((i) => i.date),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, formatter: (v: number) => v.toFixed(2) },
    },
    series: [
      {
        name: '本基金',
        type: 'line',
        data: items.map((i) => i.fund),
        showSymbol: false,
        lineStyle: softLine('#2e5be6'),
        itemStyle: { color: '#2e5be6' },
        areaStyle: areaFill('#2e5be6', 0.16),
      },
      {
        name: benchSeries.value?.benchmarkIndexCode ?? '基准指数',
        type: 'line',
        data: items.map((i) => i.benchmark),
        showSymbol: false,
        lineStyle: { color: '#0ea5a0', width: 2, type: 'dashed' as const },
        itemStyle: { color: '#0ea5a0' },
      },
    ],
  };
});

const latest = computed(() => {
  const items = nav.value?.items ?? [];
  return items.length ? items[items.length - 1]! : null;
});

/* 走势图时间窗：时间选项就在这张图的标题行，选了就只画对应区间 */
const PERIOD_DAYS: Record<Period, number> = { '1m': 31, '3m': 92, '1y': 366, '3y': 1096 };
const chartItems = computed(() => {
  const items = nav.value?.items ?? [];
  if (items.length < 2) return items;
  const lastDate = items[items.length - 1]!.navDate;
  const from = new Date(`${lastDate}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - PERIOD_DAYS[period.value]);
  const since = from.toISOString().slice(0, 10);
  const cut = items.filter((i) => i.navDate >= since);
  /* 区间内数据不足两个点时退回全量，避免图上一条线都画不出来 */
  return cut.length >= 2 ? cut : items;
});

/* 回撤水下曲线：相对历史高点的回撤随时间变化，只陈述事实 */
const drawdownOption = computed(() => {
  const items = nav.value?.items ?? [];
  if (items.length < 2) return null;
  let peak = 0;
  const rows = items.map((i) => {
    const v = Number(i.unitNav);
    if (v > peak) peak = v;
    return { date: i.navDate, pct: peak > 0 ? Number(((v / peak - 1) * 100).toFixed(4)) : 0 };
  });
  return {
    grid: { left: 8, right: 12, top: 26, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...TOOLTIP, valueFormatter: (v: number) => `${v?.toFixed(2) ?? '--'}%` },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.date),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      max: 0,
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, formatter: (v: number) => `${v}%` },
    },
    series: [
      {
        name: '回撤',
        type: 'line',
        data: rows.map((r) => r.pct),
        showSymbol: false,
        lineStyle: softLine('#2fa46c'),
        itemStyle: { color: '#2fa46c' },
        areaStyle: areaFill('#2fa46c', 0.18),
      },
    ],
  };
});

/* 月度收益：日收益按月连乘（净值日口径），用于热力表 */
interface MonthHeatCell { month: string; pct: number }
const monthlyHeat = computed<{ years: number[]; cells: Map<number, MonthHeatCell[]> } | null>(() => {
  const items = nav.value?.items ?? [];
  if (items.length < 20) return null;
  const map = new Map<string, number>();
  let prevNav: number | null = null;
  for (const it of items) {
    const v = Number(it.unitNav);
    const m = it.navDate.slice(0, 7);
    if (prevNav !== null && prevNav > 0) map.set(m, (map.get(m) ?? 1) * (v / prevNav));
    prevNav = v;
  }
  const years = [...new Set([...map.keys()].map((k) => k.slice(0, 4)))].sort();
  const cells = new Map<number, MonthHeatCell[]>();
  for (const y of years) {
    const list: MonthHeatCell[] = [];
    for (let m = 1; m <= 12; m++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      const factor = map.get(key);
      if (factor !== undefined) list.push({ month: key, pct: Number(((factor - 1) * 100).toFixed(2)) });
      else list.push({ month: key, pct: NaN });
    }
    cells.set(Number(y), list);
  }
  return { years: years.map(Number), cells };
});

/** 热力格子底色：红涨绿跌，幅度越深色越重 */
function heatStyle(pct: number): Record<string, string> {
  if (!Number.isFinite(pct) || pct === 0) return { background: 'transparent', color: 'var(--ink-faint)' };
  const a = Math.min(0.85, 0.14 + Math.abs(pct) / 8);
  return pct > 0
    ? { background: `rgba(229, 72, 77, ${a.toFixed(2)})`, color: '#fff' }
    : { background: `rgba(47, 164, 108, ${a.toFixed(2)})`, color: '#fff' };
}

/* 滚动波动率：近 20 个交易日日收益标准差年化，看波动放大/收敛 */
const rollingVolOption = computed(() => {
  const items = nav.value?.items ?? [];
  if (items.length < 33) return null;
  const navs = items.map((i) => Number(i.unitNav));
  const rets: (number | null)[] = navs.map((v, idx) => (idx > 0 && navs[idx - 1]! > 0 ? v / navs[idx - 1]! - 1 : null));
  const out: { date: string; pct: number }[] = [];
  for (let i = 20; i < items.length; i++) {
    const win = rets.slice(i - 19, i + 1).filter((r): r is number => r !== null);
    if (win.length < 12) continue;
    const mean = win.reduce((a, b) => a + b, 0) / win.length;
    const variance = win.reduce((a, b) => a + (b - mean) ** 2, 0) / (win.length - 1);
    out.push({ date: items[i]!.navDate, pct: Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(4)) });
  }
  if (out.length < 2) return null;
  return {
    grid: { left: 8, right: 12, top: 26, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...TOOLTIP, valueFormatter: (v: number) => `${v?.toFixed(2) ?? '--'}%` },
    xAxis: {
      type: 'category',
      data: out.map((r) => r.date),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, formatter: (v: number) => `${v}%` },
    },
    series: [
      {
        name: '滚动波动率',
        type: 'line',
        data: out.map((r) => r.pct),
        showSymbol: false,
        lineStyle: softLine('#2e5be6'),
        itemStyle: { color: '#2e5be6' },
        areaStyle: areaFill('#2e5be6', 0.12),
      },
    ],
  };
});

/* 调仓对比：最近两期季报快照，标出新进 / 退出 / 增持 / 减持 */
interface CompareRow {
  stockCode: string; stockName: string; industry: string | null;
  curW: number | null; prevW: number | null;
  change: 'new' | 'exit' | 'add' | 'cut' | 'flat';
  delta: number | null;
}
const holdingCompare = computed<{ curDate: string; prevDate: string; rows: CompareRow[] } | null>(() => {
  const snaps = holdingsHistory.value?.snapshots ?? [];
  if (snaps.length < 2) return null;
  const [cur, prev] = [snaps[0]!, snaps[1]!];
  const prevMap = new Map(prev.items.map((i) => [i.stockCode, Number(i.weight ?? 0)]));
  const curCodes = new Set(cur.items.map((i) => i.stockCode));
  const rows: CompareRow[] = [];
  for (const it of cur.items) {
    const cw = Number(it.weight ?? 0);
    const pw = prevMap.get(it.stockCode);
    if (pw === undefined) {
      rows.push({ stockCode: it.stockCode, stockName: it.stockName ?? it.stockCode, industry: it.industry, curW: cw, prevW: null, change: 'new', delta: null });
    } else {
      const delta = cw - pw;
      const change = delta > 0.05 ? 'add' : delta < -0.05 ? 'cut' : 'flat';
      rows.push({ stockCode: it.stockCode, stockName: it.stockName ?? it.stockCode, industry: it.industry, curW: cw, prevW: pw, change, delta });
    }
  }
  for (const it of prev.items) {
    if (!curCodes.has(it.stockCode)) {
      rows.push({ stockCode: it.stockCode, stockName: it.stockName ?? it.stockCode, industry: it.industry, curW: null, prevW: Number(it.weight ?? 0), change: 'exit', delta: null });
    }
  }
  rows.sort((a, b) => {
    const rank = { new: 0, exit: 1, add: 2, cut: 3, flat: 4 } as const;
    if (rank[a.change] !== rank[b.change]) return rank[a.change] - rank[b.change];
    return Math.abs(b.delta ?? Math.abs(b.prevW ?? 0)) - Math.abs(a.delta ?? Math.abs(a.prevW ?? 0));
  });
  return { curDate: cur.reportDate, prevDate: prev.reportDate, rows };
});

const CHANGE_LABEL: Record<CompareRow['change'], string> = { new: '新进', exit: '退出', add: '增持', cut: '减持', flat: '持平' };

const WEEKDAY = ['', '一', '二', '三', '四', '五', '六', '日'];
function dcaFreqLabel(p: DcaPlanDTO): string {
  return p.frequency === 'weekly' ? `每周${WEEKDAY[p.dayOfWeek ?? 1]}` : `每月 ${p.dayOfMonth ?? 1} 日`;
}

const metricCards = computed(() => {
  const a = analytics.value;
  if (!a) return [];
  return [
    { label: '区间收益', value: fmtPct(a.returnPct), tone: toneClass(a.returnPct), sub: `${periodOptions.find((p) => p.value === period.value)?.label}` },
    { label: '年化收益', value: fmtPct(a.annualizedPct), tone: toneClass(a.annualizedPct), sub: '几何年化口径' },
    { label: '最大回撤', value: fmtPct(a.maxDrawdownPct, 2, false), tone: 'tone-down', sub: `当前距高点 ${fmtPct(a.currentDrawdownPct, 2, false)}` },
    { label: '夏普比率', value: a.sharpe ?? '--', tone: '', sub: '每承担一单位风险的超额回报' },
    { label: '年化波动率', value: fmtPct(a.volatilityPct, 2, false), tone: '', sub: '日收益标准差年化' },
    { label: '卡玛比率', value: a.calmar ?? '--', tone: '', sub: '年化收益 ÷ 最大回撤' },
    { label: '超额收益', value: fmtPct(a.excessReturnPct), tone: toneClass(a.excessReturnPct), sub: a.benchmarkIndexCode ? `相对基准 ${a.benchmarkIndexCode}` : '未配置基准' },
    { label: '日胜率', value: fmtPct(a.winRatePct, 1, false), tone: '', sub: '区间内收涨交易日占比' },
    { label: '样本数', value: String(a.sampleCount), tone: '', sub: `计算版本 ${a.calculationVersion}` },
  ];
});

const periodChips = computed(() => analytics.value?.periodReturns ?? []);

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head" v-loading="loading">
      <div>
        <h2 class="page-title">
          {{ fund?.name ?? code }}
          <span class="code num">{{ code }}</span>
          <el-tag v-if="fund" size="small" effect="plain" class="type-tag">{{ FUND_TYPE_LABEL[fund.type] }}</el-tag>
        </h2>
        <p class="page-sub" v-if="fund">{{ fund.manager ? `基金经理 ${fund.manager}` : '' }}{{ fund.company ? ` · ${fund.company}` : '' }}</p>
      </div>
    </div>

    <!-- 最新净值 -->
    <section v-if="latest" class="latest panel">
      <div class="latest-main">
        <span class="latest-label">最新单位净值</span>
        <span class="num latest-nav" :class="toneClass(latest.dailyReturn)">{{ Number(latest.unitNav).toFixed(4) }}</span>
        <span class="num latest-ret" :class="toneClass(latest.dailyReturn)">{{ fmtPct(latest.dailyReturn) }}</span>
        <span class="latest-date num">{{ fmtDate(latest.navDate) }}</span>
      </div>
      <div class="latest-est" v-if="estimate">
        <span class="le-label">盘中估算</span>
        <span class="num le-value" :class="toneClass(estimate.estChangePct)">
          {{ estimate.estChangePct === null ? '--' : fmtPct(estimate.estChangePct) }}
        </span>
        <span v-if="estimate.estChangePct !== null" class="le-meta">
          前十大重仓股覆盖 {{ estimate.coveragePct ?? '--' }}% · {{ estimate.asOf ? fmtDateTime(estimate.asOf) : '--' }} 更新 · {{ liveConnected ? '3 秒推送' : '连接中' }} · 估算值，官方净值以基金公司披露为准
        </span>
        <span v-else class="le-meta">暂无盘中估算，交易时段自动更新</span>
      </div>
      <p class="panel-note">数据来自公开接口的收盘净值，不构成投资建议。</p>
    </section>

    <!-- 我的持仓：这只基金自己买了多少、赚了多少 -->
    <section v-if="myPosition" class="panel">
      <h3 class="panel-title">我的持仓</h3>
      <div class="mine-grid">
        <div class="mine-item">
          <span class="metric-label">持有份额</span>
          <span class="num metric-value">{{ fmtMoney(myPosition.shares) }} 份</span>
        </div>
        <div class="mine-item">
          <span class="metric-label">持仓成本</span>
          <span class="num metric-value">¥{{ fmtMoney(myPosition.costBasis) }}</span>
        </div>
        <div class="mine-item">
          <span class="metric-label">最新市值</span>
          <span class="num metric-value">¥{{ fmtMoney(myPosition.marketValue) }}</span>
        </div>
        <div class="mine-item">
          <span class="metric-label">持有收益</span>
          <span class="num metric-value" :class="toneClass(myPosition.totalReturnPct)">
            {{ myPosition.totalReturn === null ? '--' : `${Number(myPosition.totalReturn) >= 0 ? '+' : ''}${fmtMoney(myPosition.totalReturn)}` }}
            <small v-if="myPosition.totalReturnPct !== null">（{{ fmtPct(myPosition.totalReturnPct) }}）</small>
          </span>
        </div>
        <div class="mine-item">
          <span class="metric-label">当日盈亏</span>
          <span class="num metric-value" :class="toneClass(myPosition.dayProfit)">
            {{ myPosition.dayProfit === null ? '--' : `${Number(myPosition.dayProfit) >= 0 ? '+' : ''}${fmtMoney(myPosition.dayProfit)}` }}
          </span>
        </div>
        <div class="mine-item">
          <span class="metric-label">净值日</span>
          <span class="num metric-value">{{ fmtDate(myPosition.navDate) }}</span>
        </div>
      </div>
      <p class="panel-note">收益由你的交易流水与最新净值折算，仅作记录参考，不构成投资建议。</p>
    </section>

    <!-- 分时段收益 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">分时段收益</h3>
      <div v-if="periodChips.length" class="period-chips">
        <div v-for="p in periodChips" :key="p.key" class="period-chip">
          <span class="pc-label">{{ p.label }}</span>
          <span class="num pc-value" :class="toneClass(p.returnPct)">{{ fmtPct(p.returnPct) }}</span>
        </div>
      </div>
      <p class="panel-note">按日历区间取净值基点计算；区间数据不足时显示 --。</p>
    </section>

    <!-- 净值走势 -->
    <section class="panel" v-loading="loading">
      <div class="chart-head">
        <h3 class="panel-title">净值走势</h3>
        <el-radio-group v-model="period" size="small">
          <el-radio-button v-for="p in periodOptions" :key="p.value" :value="p.value">{{ p.label }}</el-radio-button>
        </el-radio-group>
      </div>
      <NavChart v-if="chartItems.length" :items="chartItems" :thresholds="navThresholds" :height="300" />
      <el-empty v-else-if="!loading" description="暂无净值数据" />
    </section>

    <!-- 回撤水下曲线 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">回撤水下曲线</h3>
      <EChart v-if="drawdownOption" :option="drawdownOption" :height="220" />
      <p v-else-if="!loading" class="panel-note">净值数据不足，暂无法计算回撤。</p>
      <p class="panel-note">曲线在零轴下方越深，表示当前距离历史高点跌得越多；回到零轴即收复前高。</p>
    </section>

    <!-- 月度收益热力表 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">月度收益</h3>
      <div v-if="monthlyHeat" class="heat-scroll">
        <table class="heat-table">
          <thead>
            <tr><th class="heat-year">年份</th><th v-for="m in 12" :key="m">{{ m }}月</th></tr>
          </thead>
          <tbody>
            <tr v-for="y in monthlyHeat.years" :key="y">
              <th class="heat-year num">{{ y }}</th>
              <td v-for="c in monthlyHeat.cells.get(y)!" :key="c.month" class="num heat-cell" :style="heatStyle(c.pct)">
                {{ Number.isFinite(c.pct) ? c.pct.toFixed(1) : '' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!loading" class="panel-note">净值数据不足，暂无法计算月度收益。</p>
      <p class="panel-note">按日净值逐月连乘；红涨绿跌，颜色越深幅度越大。历史收益不代表未来表现。</p>
    </section>

    <!-- 滚动波动率 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">滚动波动率（近 20 个交易日年化）</h3>
      <EChart v-if="rollingVolOption" :option="rollingVolOption" :height="220" />
      <p v-else-if="!loading" class="panel-note">净值数据不足，暂无法计算滚动波动率。</p>
      <p class="panel-note">波动率抬升往往伴随行情加剧，可结合「近20日波动率」提醒一起盯。</p>
    </section>

    <!-- 基金 vs 基准 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">基金 vs 基准指数（首日归一化）</h3>
      <EChart v-if="compareOption" :option="compareOption" :height="260" />
      <p v-else class="panel-note">该基金未配置基准指数，暂无对比数据。</p>
    </section>

    <!-- 分析指标 -->
    <section class="metrics" v-loading="loading">
      <div v-for="m in metricCards" :key="m.label" class="panel metric">
        <span class="metric-label">{{ m.label }}</span>
        <span class="num metric-value" :class="m.tone">{{ m.value }}</span>
        <span class="metric-sub">{{ m.sub }}</span>
      </div>
    </section>

    <!-- 重仓股 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">重仓股（季报披露）</h3>
      <p class="panel-note" v-if="holdings?.reportDate">报告期：{{ fmtDate(holdings.reportDate) }}。重仓股按报告期保留快照，可比较调仓动向。</p>
      <el-table v-if="holdings?.items.length" :data="holdings.items" size="small">
        <el-table-column label="股票" :min-width="isMobile ? 120 : 140">
          <template #default="{ row }">
            <span>{{ row.stockName }}</span>
            <span class="num code-inline">{{ row.stockCode }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!isMobile" label="行业" min-width="110">
          <template #default="{ row }">{{ row.industry ?? '未披露' }}</template>
        </el-table-column>
        <el-table-column label="占净值比" width="110" align="right">
          <template #default="{ row }"><span class="num">{{ row.weight }}%</span></template>
        </el-table-column>
      </el-table>
      <p v-else-if="!loading" class="panel-note">暂无重仓股数据，可触发一次同步抓取。</p>
    </section>

    <!-- 调仓对比：跨报告期看新进 / 退出 / 增持 / 减持 -->
    <section v-if="holdingCompare" class="panel">
      <h3 class="panel-title">调仓对比</h3>
      <p class="panel-note">
        报告期 {{ holdingCompare.prevDate }} → {{ holdingCompare.curDate }}；重仓股按季报披露，调仓以季报快照为准，存在滞后。
      </p>
      <el-table :data="holdingCompare.rows" size="small">
        <el-table-column label="股票" :min-width="isMobile ? 120 : 150">
          <template #default="{ row }">
            <span>{{ row.stockName }}</span>
            <span class="num code-inline">{{ row.stockCode }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!isMobile" label="行业" min-width="100">
          <template #default="{ row }">{{ row.industry ?? '未披露' }}</template>
        </el-table-column>
        <el-table-column label="本期占净值比" width="110" align="right">
          <template #default="{ row }"><span class="num">{{ row.curW === null ? '--' : `${row.curW.toFixed(2)}%` }}</span></template>
        </el-table-column>
        <el-table-column label="上期占净值比" width="110" align="right">
          <template #default="{ row }"><span class="num">{{ row.prevW === null ? '--' : `${row.prevW.toFixed(2)}%` }}</span></template>
        </el-table-column>
        <el-table-column label="变动" width="120" align="right">
          <template #default="{ row }">
            <span class="change" :class="`change-${row.change}`">
              {{ CHANGE_LABEL[row.change as keyof typeof CHANGE_LABEL] }}
              <template v-if="row.delta !== null && row.change !== 'flat'"> {{ row.delta > 0 ? '+' : '' }}{{ row.delta.toFixed(2) }}%</template>
            </span>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <!-- 盯守与定投：这只基金身上的提醒规则、触发记录与定投计划 -->
    <section class="panel">
      <h3 class="panel-title">这只基金的盯守与定投</h3>
      <div class="watch-grid">
        <div class="watch-col">
          <h4 class="watch-sub">提醒规则</h4>
          <template v-if="myAlerts.length">
            <div v-for="a in myAlerts" :key="a.id" class="watch-item">
              <span>{{ METRIC_LABEL[a.metric] }}</span>
              <span class="num dim">{{ a.enabled ? '盯守中' : '已暂停' }}</span>
            </div>
          </template>
          <p v-else class="panel-note">还没有针对这只基金的提醒，去「提醒设置」加一条。</p>
        </div>
        <div class="watch-col">
          <h4 class="watch-sub">触发记录</h4>
          <template v-if="myEvents.length">
            <div v-for="e in myEvents" :key="e.id" class="watch-item">
              <span>{{ METRIC_LABEL[e.metric] }}</span>
              <span class="num dim">{{ e.state === 'entered' ? '到线' : '回线内' }} · {{ fmtDate(e.metricDate) }}</span>
            </div>
          </template>
          <p v-else class="panel-note">暂无触发记录。灯不亮，就是最好的消息。</p>
        </div>
        <div class="watch-col">
          <h4 class="watch-sub">定投计划</h4>
          <template v-if="myDcaPlans.length">
            <div v-for="p in myDcaPlans" :key="p.id" class="watch-item">
              <span>¥{{ fmtMoney(p.amount) }} · {{ dcaFreqLabel(p) }}</span>
              <span class="num dim">{{ p.enabled ? `下次 ${fmtDate(p.nextDueDate)}` : '已暂停' }}</span>
            </div>
          </template>
          <p v-else class="panel-note">没有关联的定投计划，需要的话去「定投计划」建一个。</p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.code { font-size: 14px; color: var(--ink-dim); margin-left: 8px; font-weight: 500; }
.type-tag { margin-left: 10px; vertical-align: 2px; }

/* 净值走势标题行：标题在左，时间选项在右，就落在折线图正上方 */
.chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.chart-head .panel-title { margin: 0; }

.latest { margin-bottom: 14px; }
.latest-main { display: flex; align-items: baseline; gap: 12px; margin-bottom: 6px; }
.latest-label { font-size: 13px; color: var(--ink-dim); }
.latest-nav { font-size: 32px; font-weight: 700; }
.latest-ret { font-size: 15px; font-weight: 600; }
.latest-date { font-size: 12px; color: var(--ink-faint); margin-left: auto; }
.latest-est { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin-bottom: 6px; }
.le-label { font-size: 13px; color: var(--ink-dim); }
.le-value { font-size: 18px; font-weight: 700; }
.le-meta { font-size: 11px; color: var(--ink-faint); }

.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 14px;
  margin: 14px 0;
}
.metric { display: flex; flex-direction: column; gap: 4px; padding: 16px; }
.metric-label { font-size: 12px; color: var(--ink-dim); }
.metric-value { font-size: 20px; font-weight: 700; }
.metric-sub { font-size: 11px; color: var(--ink-faint); }

.period-chips {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}
.period-chip { display: flex; flex-direction: column; gap: 2px; background: var(--panel-2); border-radius: var(--radius-sm); padding: 10px 12px; }
.pc-label { font-size: 12px; color: var(--ink-dim); }
.pc-value { font-size: 17px; font-weight: 700; }

.code-inline { color: var(--ink-faint); font-size: 11px; margin-left: 8px; }

.mine-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 14px;
}
.mine-item { display: flex; flex-direction: column; gap: 4px; background: var(--panel-2); border-radius: var(--radius-sm); padding: 13px 14px; }
.mine-item .metric-value { font-size: 18px; }
.mine-item small { font-size: 12px; font-weight: 500; }

.heat-scroll { overflow-x: auto; }
.heat-table { border-collapse: separate; border-spacing: 3px; width: 100%; min-width: 640px; }
.heat-table th { font-size: 11px; font-weight: 500; color: var(--ink-dim); padding: 2px 4px; text-align: center; }
.heat-table .heat-year { text-align: left; white-space: nowrap; }
.heat-cell { border-radius: 5px; padding: 7px 0; text-align: center; font-size: 11px; min-width: 44px; }

.watch-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}
.watch-col { background: var(--panel-2); border-radius: var(--radius-sm); padding: 14px; }
.watch-sub { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--ink); }
.watch-item {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  padding: 7px 0;
  font-size: 13px;
}
.watch-col .panel-note { margin: 0; }

.change { font-size: 12px; font-weight: 600; }
.change-new { color: var(--up); }
.change-add { color: var(--up); }
.change-exit { color: var(--down); }
.change-cut { color: var(--down); }
.change-flat { color: var(--ink-faint); font-weight: 500; }

.dim { color: var(--ink-dim); }

@media (max-width: 768px) {
  .page-head .el-radio-group { width: 100%; }
  .chart-head { gap: 8px; }
  .chart-head .el-radio-group { width: 100%; }
  .latest { margin-bottom: 12px; }
  .latest-main { flex-wrap: wrap; gap: 4px 10px; }
  .latest-nav { font-size: 26px; }
  .latest-date { flex-basis: 100%; margin-left: 0; }
  .latest-est { gap: 6px; }
  .le-meta { font-size: 11px; line-height: 1.6; }
  .metrics { gap: 10px; margin: 12px 0; }
  .metric { padding: 13px; }
  .metric-value { font-size: 18px; }
  .period-chips { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .period-chip { padding: 9px 10px; }
  .pc-value { font-size: 15px; }
  .panel { margin-bottom: 12px; }
  .mine-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .mine-item { padding: 11px 12px; }
  .mine-item .metric-value { font-size: 16px; }
  .watch-grid { grid-template-columns: 1fr; gap: 10px; }
  .type-tag { margin-left: 6px; }
}
</style>
