<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { Refresh } from '@element-plus/icons-vue';
import { api } from '@/api';
import type { DashboardDTO, IndexSeriesDTO, MarketSentimentDTO, MarketValuationDTO, PortfolioAnalyticsDTO, PortfolioIntradayDTO } from '@/api/types';
import { fmtMoney, fmtNum, fmtPct, fmtDate, fmtDateTime, fmtAmountYi, volumeLevel, toneClass, METRIC_LABEL, DIRECTION_LABEL } from '@/utils/format';
import { useMarketStream } from '@/composables/useMarketStream';
import MetricTip from '@/components/MetricTip.vue';
import SignalLamp from '@/components/SignalLamp.vue';
import EChart from '@/components/EChart.vue';
import DataCards from '@/components/DataCards.vue';
import { useIsMobile } from '@/composables/useIsMobile';
import { CHART_COLORS, AXIS_TEXT, SPLIT_LINE, TOOLTIP, softLine, areaFill } from '@/components/chartStyles';

const router = useRouter();
const isMobile = useIsMobile();
const loading = ref(true);
const syncing = ref(false);
const data = ref<DashboardDTO | null>(null);
const analysis = ref<PortfolioAnalyticsDTO | null>(null);
const lampRules = ref<Awaited<ReturnType<typeof api.alerts>>>([]);
const sentiment = ref<MarketSentimentDTO | null>(null);
const valuation = ref<MarketValuationDTO | null>(null);

async function load() {
  loading.value = true;
  try {
    const [d, rules, ana, senti, vali] = await Promise.all([
      api.dashboard(),
      api.alerts(),
      api.analysisOverview(),
      api.marketSentiment().catch(() => null),
      api.marketValuation().catch(() => null),
    ]);
    data.value = d;
    lampRules.value = rules;
    analysis.value = ana;
    sentiment.value = senti;
    valuation.value = vali;
  } finally {
    loading.value = false;
  }
}

/* 交易时段每分钟静默刷新；非交易时段 5 分钟一次 */
/* 实时推送：指数与盘中估算放在独立的计算属性里，**不再改写 data.value**。
   否则每 3 秒一帧都会生成新的 data 对象，让组合走势/回撤/行业/收益榜这些
   依赖 data 的 computed 全部重算，5 张图跟着整块重绘。 */
const { snapshot: live, connected: liveConnected } = useMarketStream();

const liveIndexMap = computed(() => new Map((live.value?.indices ?? []).map((i) => [i.indexCode, i])));
const liveTradeDate = computed(() => live.value?.asOf.slice(0, 10) ?? null);

/** 指数快照（成交额 / 放量倍数）：来自服务端日线快照，不随实时帧重算 */
const indexQuoteMap = computed(() => new Map((data.value?.indices ?? []).map((i) => [i.indexCode, i])));

/** 指数迷你走势 + 最新点位：只依赖 live 快照，盘中每帧更新（图很小，代价可忽略） */
const indexSeries = computed<IndexSeriesDTO[]>(() => {
  const series = data.value?.indexSeries ?? [];
  const tradeDate = liveTradeDate.value;
  if (!tradeDate) return series;
  return series.map((ser) => {
    const q = liveIndexMap.value.get(ser.indexCode);
    if (!q) return ser;
    const points = [...ser.points];
    const last = points[points.length - 1];
    if (last && last.date === tradeDate) points[points.length - 1] = { date: tradeDate, close: String(q.close) };
    else points.push({ date: tradeDate, close: String(q.close) });
    return { ...ser, changePct: String(q.changePct), points };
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

const isLit = (ruleId: number) => (data.value?.recentEvents ?? []).some((ev) => ev.alertId === ruleId && ev.state === 'entered');
const anyLit = computed(() => lampRules.value.some((r) => r.enabled && isLit(r.id)));

async function sync() {
  syncing.value = true;
  try {
    const res = await api.sync('all');
    if (res.status === 'failed') ElMessage.error(`同步执行失败：${res.error ?? '未知错误'}`);
    else if (res.status === 'skipped') ElMessage.warning('已有同类型任务在执行中，请稍后');
    else ElMessage.success('同步已在后台开始，完成后页面会自动刷新');
    setTimeout(load, 2500);
  } finally {
    syncing.value = false;
  }
}

const summary = computed(() => data.value?.summary);

/* 盘中估算：按季报前十大重仓股实时行情推算，官方净值披露前参考 */
const intradayMap = computed(
  () => new Map((intraday.value?.funds ?? []).map((f) => [f.fundCode, f]))
);

/* 组合走势：区间切换 + 分时段收益 */
const seriesRange = ref<'3m' | '6m' | '1y' | 'all'>('all');
const rangeOptions = [
  { label: '近3月', value: '3m' },
  { label: '近6月', value: '6m' },
  { label: '近1年', value: '1y' },
  { label: '全部', value: 'all' },
] as const;

const portfolioPoints = computed(() => {
  const pts = data.value?.portfolioSeries.points ?? [];
  if (seriesRange.value === 'all') return pts;
  const days = seriesRange.value === '3m' ? 91 : seriesRange.value === '6m' ? 183 : 365;
  const cutoff = Date.now() - days * 86400000;
  const sliced = pts.filter((p) => new Date(p.date).getTime() >= cutoff);
  return sliced.length >= 2 ? sliced : pts;
});

const portfolioOption = computed(() => {
  const pts = portfolioPoints.value;
  if (pts.length < 2) return null;
  return {
    grid: { left: 8, right: 12, top: 26, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...TOOLTIP, valueFormatter: (v: number) => (typeof v === 'number' ? `${v.toFixed(2)}%` : '--') },
    legend: { top: 0, right: 0, textStyle: { color: '#51607a', fontSize: 11 }, itemWidth: 14 },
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
      axisLabel: { ...AXIS_TEXT, formatter: (v: number) => `${v.toFixed(0)}%` },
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

const portfolioReturns = computed(() => data.value?.portfolioSeries.periodReturns ?? []);

const statCards = computed(() => {
  const s = summary.value;
  if (!s) return [];
  return [
    { label: '持仓市值', value: `¥${fmtMoney(s.totalValue)}`, tone: '', sub: `成本 ¥${fmtMoney(s.totalCost)}` },
    { label: '累计收益', value: `${fmtMoney(s.totalReturn, 2)}`, tone: toneClass(s.totalReturn), sub: `${fmtPct(s.totalReturnPct)} · 投入 ¥${fmtMoney(s.totalInvested)}`, sign: true },
    { label: '当日盈亏', value: `${fmtMoney(s.dayProfit, 2)}`, tone: toneClass(s.dayProfit), sub: '按最新净值日涨跌估算', sign: true },
    { label: '净值截至', value: fmtDate(s.asOfDate), tone: '', sub: '收盘净值口径，非实时' },
  ];
});

/** XIRR：资金加权收益，与走势图的 TWR 并列，说明分批投入后的真实年化 */
const xirrPct = computed(() => analysis.value?.xirr.pct ?? null);

/* 收益归因 / 大类资产 / 重叠押注 */
const attribution = computed(() => data.value?.portfolioSeries.contribution ?? []);
const assets = computed(() => analysis.value?.assetAllocation ?? []);
const overlap = computed(() => analysis.value?.overlap ?? []);

/* 月度收益热力图：按年 × 月排列 */
const heatYears = computed(() => {
  const byYear = new Map<string, Map<number, number>>();
  for (const m of data.value?.portfolioSeries.monthlyReturns ?? []) {
    const y = m.month.slice(0, 4);
    const mon = Number(m.month.slice(5, 7));
    const mp = byYear.get(y) ?? new Map<number, number>();
    mp.set(mon, Number(m.pct));
    byYear.set(y, mp);
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([year, mp]) => ({
      year,
      months: Array.from({ length: 12 }, (_, i) => (mp.has(i + 1) ? mp.get(i + 1)! : null)),
    }));
});
const heatMax = computed(() => {
  let mx = 0;
  for (const y of heatYears.value) for (const v of y.months) if (v !== null) mx = Math.max(mx, Math.abs(v));
  return mx || 1;
});
function heatStyle(v: number | null) {
  if (v === null) return {};
  const alpha = Math.min(1, (Math.abs(v) / heatMax.value) * 0.85 + 0.14);
  return { background: v >= 0 ? `rgba(229,72,77,${alpha})` : `rgba(47,164,108,${alpha})` };
}

/* 回撤水下曲线 */
const drawdownOption = computed(() => {
  const dd = data.value?.portfolioSeries.drawdown ?? [];
  if (dd.length < 2) return null;
  return {
    grid: { left: 8, right: 12, top: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...TOOLTIP, valueFormatter: (v: number) => `${Number(v).toFixed(2)}%` },
    xAxis: {
      type: 'category',
      data: dd.map((d) => d.date),
      axisLine: { lineStyle: { color: '#d6deea' } },
      axisLabel: AXIS_TEXT,
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      max: 0,
      splitLine: SPLIT_LINE,
      axisLabel: { ...AXIS_TEXT, formatter: (v: number) => `${v.toFixed(1)}%` },
    },
    series: [
      {
        type: 'line',
        data: dd.map((d) => Number(d.pct)),
        showSymbol: false,
        lineStyle: softLine('#2fa46c'),
        itemStyle: { color: '#2fa46c' },
        areaStyle: areaFill('#2fa46c', 0.2),
      },
    ],
  };
});

const positions = computed(() => summary.value?.positions ?? []);

function openRow(row: { fundCode: string }) {
  router.push({ name: 'fund-detail', params: { code: row.fundCode } });
}

/* 行业分布环形图 */
const industryOption = computed(() => {
  const by = data.value?.industry.byIndustry ?? [];
  return {
    color: CHART_COLORS,
    tooltip: { trigger: 'item', ...TOOLTIP, formatter: (p: { name: string; percent: number }) => `${p.name}：${p.percent}%` },
    legend: { type: 'scroll', orient: 'vertical', right: 0, top: 'middle', textStyle: { color: '#51607a', fontSize: 11 }, pageIconColor: '#2e5be6', pageTextStyle: { color: '#51607a' } },
    series: [
      {
        type: 'pie',
        radius: ['52%', '74%'],
        center: ['38%', '50%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: '#ffffff', borderWidth: 2 },
        label: { show: false },
        data: by.slice(0, 8).map((i) => ({ name: i.name, value: Number(i.weight) })),
      },
    ],
  };
});

/* 持仓累计收益横向条形图 */
const returnsOption = computed(() => {
  const list = [...positions.value]
    .filter((p) => p.totalReturnPct !== null)
    .sort((a, b) => Number(b.totalReturnPct) - Number(a.totalReturnPct));
  return {
    grid: { left: 8, right: 30, top: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, ...TOOLTIP, formatter: (params: unknown) => {
      const p = (params as { name: string; value: number; marker: string }[])[0];
      return `${p?.name}<br/>${p?.marker} 累计收益 <b>${p?.value.toFixed(2)}%</b>`;
    } },
    xAxis: { type: 'value', splitLine: SPLIT_LINE, axisLabel: { ...AXIS_TEXT, formatter: (v: number) => `${v}%` } },
    yAxis: {
      type: 'category',
      data: list.map((p) => p.fundName.length > 8 ? `${p.fundName.slice(0, 8)}…` : p.fundName),
      axisLabel: { ...AXIS_TEXT, fontSize: 12 },
      axisTick: { show: false },
      axisLine: { show: false },
      inverse: true,
    },
    series: [
      {
        type: 'bar',
        data: list.map((p) => ({
          value: Number(p.totalReturnPct),
          itemStyle: {
            color: Number(p.totalReturnPct) >= 0
              ? { type: 'linear' as const, x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: 'rgba(229,72,77,0.3)' }, { offset: 1, color: '#e5484d' }] }
              : { type: 'linear' as const, x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: 'rgba(47,164,108,0.3)' }, { offset: 1, color: '#2fa46c' }] },
            borderRadius: [0, 3, 3, 0],
          },
        })),
        barWidth: 14,
        label: { show: true, position: 'right', color: '#51607a', fontSize: 11, fontFamily: 'Space Grotesk', formatter: (p: { value: number }) => `${p.value.toFixed(1)}%` },
      },
    ],
  };
});

/* 指数迷你走势 */
function sparkOption(s: IndexSeriesDTO) {
  const vals = s.points.map((p) => Number(p.close));
  const up = Number(s.changePct ?? 0) >= 0;
  const color = up ? '#e5484d' : '#2fa46c';
  return {
    grid: { left: 0, right: 0, top: 2, bottom: 0 },
    tooltip: { trigger: 'axis', ...TOOLTIP, formatter: (params: unknown) => {
      const p = (params as { name: string; value: number }[])[0];
      return `${p?.name}<br/>收盘 <b>${p?.value.toFixed(2)}</b>`;
    } },
    xAxis: { type: 'category', show: false, data: s.points.map((p) => p.date) },
    yAxis: { type: 'value', show: false, scale: true },
    series: [
      {
        type: 'line',
        data: vals,
        showSymbol: false,
        lineStyle: softLine(color),
        itemStyle: { color },
        areaStyle: areaFill(color, 0.12),
      },
    ],
  };
}

/* 情绪配色：沿用红涨绿跌的约定——恐慌偏绿、贪婪偏红、中性灰 */
const sentimentColor = computed(() => {
  const lv = sentiment.value?.level;
  if (lv === 'extreme_fear' || lv === 'fear') return '#2fa46c';
  if (lv === 'extreme_greed' || lv === 'greed') return '#e5484d';
  return '#98a2b3';
});

function compColor(score: number): string {
  if (score <= 40) return '#2fa46c';
  if (score <= 60) return '#98a2b3';
  return '#e5484d';
}

/** 60 日情绪分迷你曲线：50 分为中性虚线 */
const sentimentOption = computed(() => {
  const s = sentiment.value;
  if (!s?.history.length) return null;
  const color = sentimentColor.value;
  return {
    grid: { left: 0, right: 0, top: 4, bottom: 0 },
    tooltip: {
      trigger: 'axis',
      ...TOOLTIP,
      formatter: (params: unknown) => {
        const p = (params as { name: string; value: number }[])[0];
        return `${p?.name}<br/>情绪分 <b>${p?.value}</b>`;
      },
    },
    xAxis: { type: 'category', show: false, data: s.history.map((h) => h.date) },
    yAxis: { type: 'value', show: false, min: 0, max: 100 },
    series: [
      {
        type: 'line',
        data: s.history.map((h) => h.score),
        showSymbol: false,
        lineStyle: softLine(color),
        itemStyle: { color },
        areaStyle: areaFill(color, 0.1),
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { type: 'dashed', color: '#98a2b3', width: 1 },
          data: [{ yAxis: 50 }],
        },
      },
    ],
  };
});

function goIndexDetail() {
  /* 指数暂无详情页 */
}

/* 股债性价比：ERP 迷你走势，0 轴为股债平衡线 */
const valuationOption = computed(() => {
  const v = valuation.value;
  if (!v?.history.length) return null;
  const color = CHART_COLORS[0]!;
  return {
    grid: { left: 0, right: 0, top: 4, bottom: 0 },
    tooltip: {
      trigger: 'axis',
      ...TOOLTIP,
      formatter: (params: unknown) => {
        const p = (params as { name: string; value: number }[])[0];
        return `${p?.name}<br/>股债利差 <b>${p?.value}</b> pp`;
      },
    },
    xAxis: { type: 'category', show: false, data: v.history.map((h) => h.date) },
    yAxis: { type: 'value', show: false },
    series: [
      {
        type: 'line',
        data: v.history.map((h) => Number(h.erp)),
        showSymbol: false,
        lineStyle: softLine(color),
        itemStyle: { color },
        areaStyle: areaFill(color, 0.1),
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { type: 'dashed', color: '#98a2b3', width: 1 },
          data: [{ yAxis: 0 }],
        },
      },
    ],
  };
});

/** ERP 分位着色：越高说明股票相对债券越有吸引力，≥70 用信号琥珀提示 */
const erpPercentileCls = computed(() => {
  const p = Number(valuation.value?.erpPercentile);
  if (!Number.isFinite(p)) return '';
  if (p >= 70) return 'vb-high';
  if (p <= 30) return 'vb-low';
  return '';
});

onMounted(() => load());
</script>

<template>
  <div class="page" v-loading="loading">
    <!-- KPI 概览 -->
    <section class="stats">
      <div v-for="c in statCards" :key="c.label" class="panel stat">
        <span class="stat-label">{{ c.label }}</span>
        <span class="stat-value num" :class="c.tone">
          <template v-if="c.sign">{{ Number(c.value) >= 0 ? '+' : '' }}{{ c.value }}</template>
          <template v-else>{{ c.value }}</template>
        </span>
        <span class="stat-sub" :class="c.tone">{{ c.sub }}</span>
      </div>
    </section>

    <!-- 盘中估算：官方净值披露前的近似，交易时段自动刷新 -->
    <section v-if="intraday && intraday.estChangePct !== null" class="panel intraday-bar">
      <div class="ib-main">
        <span class="ib-label">盘中估算</span>
        <span class="num ib-value" :class="toneClass(intraday.estChangePct)">{{ fmtPct(intraday.estChangePct) }}</span>
        <span class="ib-meta">
          按季报前十大重仓股实时行情、以持仓市值加权 · 覆盖 {{ intraday.funds.length }} 只基金
        </span>
      </div>
      <div class="ib-side">
        <span class="ib-time num">{{ intraday.asOf ? fmtDateTime(intraday.asOf) : '--' }} 更新</span>
        <span class="ib-note">{{ liveConnected ? '3 秒实时推送' : '连接中…' }} · 估算值</span>
      </div>
    </section>

    <!-- 市场情绪：自算恐贪指数，客观统计非投资建议 -->
    <section v-if="sentiment && sentiment.score !== null" class="panel sentiment-bar">
      <div class="sb-main">
        <span class="sb-label">市场情绪</span>
        <span class="num sb-score" :style="{ color: sentimentColor }">{{ sentiment.score }}</span>
        <span class="sb-level" :style="{ color: sentimentColor }">{{ sentiment.levelLabel }}</span>
        <span class="num sb-date">{{ fmtDate(sentiment.asOf) }}</span>
      </div>
      <ul class="sb-comps">
        <li v-for="c in sentiment.components" :key="c.key">
          <span class="sb-comp-label">{{ c.label }}</span>
          <span class="sb-comp-track">
            <span class="sb-comp-fill" :style="{ width: c.score + '%', background: compColor(c.score) }"></span>
          </span>
          <span class="num sb-comp-value">{{ c.value }}</span>
        </li>
      </ul>
      <div class="sb-chart">
        <EChart v-if="sentimentOption" :option="sentimentOption" :height="isMobile ? 72 : 88" />
        <span class="sb-note">{{ sentiment.note }}</span>
      </div>
    </section>

    <!-- 股债性价比：沪深300盈利收益率 vs 10年国债收益率（FED 模型），只给信号 -->
    <section v-if="valuation && valuation.erpPct !== null" class="panel valuation-bar">
      <div class="vb-main">
        <span class="sb-label">股债性价比</span>
        <MetricTip metric="erp">
          <span class="num vb-erp"><span class="tip-term">{{ fmtNum(valuation.erpPct) }}</span><small>pp</small></span>
        </MetricTip>
        <span v-if="valuation.erpPercentile" class="vb-level" :class="erpPercentileCls">
          历史分位 {{ valuation.erpPercentile }}%
        </span>
        <span class="num sb-date">{{ fmtDate(valuation.asOf) }}</span>
      </div>
      <ul class="vb-facts">
        <li>
          <MetricTip metric="pe"><span class="sb-comp-label tip-term">{{ valuation.indexName }} PE</span></MetricTip>
          <span class="num">{{ fmtNum(valuation.pe, 2) }}</span>
        </li>
        <li>
          <MetricTip metric="earningsYield"><span class="sb-comp-label tip-term">盈利收益率</span></MetricTip>
          <span class="num">{{ fmtNum(valuation.earningsYieldPct, 2) }}%</span>
        </li>
        <li>
          <MetricTip metric="bondYield"><span class="sb-comp-label tip-term">10 年国债</span></MetricTip>
          <span class="num">{{ fmtNum(valuation.bondYieldPct, 2) }}%</span>
        </li>
      </ul>
      <div class="sb-chart">
        <EChart v-if="valuationOption" :option="valuationOption" :height="isMobile ? 72 : 88" />
        <span class="sb-note">{{ valuation.note }}</span>
      </div>
    </section>

    <!-- 组合走势：时间加权收益 vs 沪深300 -->
    <section v-if="portfolioOption" class="panel portfolio-panel">
      <div class="chart-head">
        <div class="chart-head-title">
          <h2 class="panel-title">组合走势</h2>
          <span class="chart-note">
            时间加权收益，现金流按发生日修正；虚线为沪深300 同期。
            <span class="xirr-note">资金加权 XIRR <b class="num" :class="toneClass(xirrPct)">{{ xirrPct === null ? '--' : fmtPct(xirrPct) }}</b></span>
          </span>
        </div>
        <div class="range-wrap">
          <span v-for="r in portfolioReturns" :key="r.key" class="range-chip num" :class="toneClass(r.returnPct)">
            {{ r.label }} <b>{{ fmtPct(r.returnPct, 2, false) }}</b>
          </span>
          <el-radio-group v-model="seriesRange" size="small">
            <el-radio-button v-for="o in rangeOptions" :key="o.value" :value="o.value">{{ o.label }}</el-radio-button>
          </el-radio-group>
        </div>
      </div>
      <EChart :option="portfolioOption" :height="isMobile ? 240 : 300" />
    </section>

    <!-- 收益归因 + 大类资产 -->
    <div class="two-col">
      <section class="panel">
        <h2 class="panel-title">收益归因</h2>
        <p class="panel-note">各基金贡献的价格损益（元），可加总为组合区间总损益</p>
        <ul v-if="attribution.length" class="attr-list">
          <li v-for="c in attribution" :key="c.fundCode" class="attr-row">
            <span class="attr-name" :title="c.fundName">{{ c.fundName }}</span>
            <div class="attr-track">
              <div class="attr-fill" :class="Number(c.amount) >= 0 ? 'pos' : 'neg'" :style="{ width: Number(c.weightPct) + '%' }"></div>
            </div>
            <span class="num attr-amt" :class="toneClass(c.amount)">{{ fmtMoney(c.amount) }}</span>
          </li>
        </ul>
        <p v-else class="panel-note">暂无归因数据。</p>
      </section>

      <section class="panel">
        <h2 class="panel-title">大类资产</h2>
        <p class="panel-note">按基金类型加权市值，未含现金</p>
        <template v-if="assets.length">
          <div class="asset-stack">
            <div
              v-for="a in assets"
              :key="a.type"
              class="asset-seg"
              :class="'seg-' + a.type"
              :style="{ width: Number(a.weightPct) + '%' }"
            ></div>
          </div>
          <ul class="asset-legend">
            <li v-for="a in assets" :key="a.type">
              <span class="dot" :class="'seg-' + a.type"></span>
              <span class="asset-name">{{ a.name }}</span>
              <span class="num asset-pct">{{ a.weightPct }}%</span>
              <span class="num asset-val">¥{{ fmtMoney(a.value) }}</span>
            </li>
          </ul>
        </template>
        <p v-else class="panel-note">暂无持仓。</p>
      </section>
    </div>

    <!-- 月度收益 + 回撤 -->
    <div class="two-col">
      <section class="panel">
        <h2 class="panel-title">月度收益</h2>
        <p class="panel-note">时间加权日收益按期连乘，红涨绿跌，色越深幅度越大</p>
        <div v-if="heatYears.length" class="heat-scroll">
          <div class="heat">
            <div v-for="y in heatYears" :key="y.year" class="heat-row">
              <span class="heat-year num">{{ y.year }}</span>
              <span
                v-for="(v, i) in y.months"
                :key="i"
                class="heat-cell num"
                :class="{ strong: v !== null && Math.abs(v) / heatMax > 0.45, empty: v === null }"
                :style="heatStyle(v)"
                :title="v === null ? '无数据' : `${y.year}-${i + 1}：${v.toFixed(2)}%`"
              >
                {{ v === null ? '' : v.toFixed(1) }}
              </span>
            </div>
            <div class="heat-row heat-axis">
              <span class="heat-year"></span>
              <span v-for="m in 12" :key="m" class="heat-cell axis">{{ m }}</span>
            </div>
          </div>
        </div>
        <p v-else class="panel-note">暂无月度数据。</p>
      </section>

      <section class="panel">
        <h2 class="panel-title">回撤水下曲线</h2>
        <p class="panel-note">相对组合历史高点的回撤，贴 0 轴即为新高</p>
        <EChart v-if="drawdownOption" :option="drawdownOption" :height="220" />
        <p v-else class="panel-note">数据不足。</p>
      </section>
    </div>

    <!-- 信号灯带 -->
    <section class="panel lamp-band">
      <div class="band-head">
        <h2 class="panel-title">信号灯带</h2>
        <span class="band-status" :class="{ lit: anyLit }">
          {{ anyLit ? '有信号到线，请查收' : '全部盯守中，一切平静' }}
        </span>
        <el-button :icon="Refresh" text size="small" :loading="syncing" @click="sync">同步数据</el-button>
      </div>
      <div v-if="lampRules.length" class="lamp-grid">
        <SignalLamp v-for="r in lampRules" :key="r.id" :rule="r" :lit="r.enabled && isLit(r.id)" />
      </div>
      <p v-else class="panel-note">
        还没有提醒规则。到「提醒设置」建一条，系统就会开始替你盯守。
      </p>
      <p class="panel-note">灯亮只代表「到线了」，是否操作由你决定，不构成投资建议。</p>
    </section>

    <!-- 大盘指数：数值 + 60 日迷你走势 -->
    <section class="panel">
      <h2 class="panel-title">大盘指数</h2>
      <div v-if="indexSeries.length" class="index-grid">
        <div v-for="s in indexSeries" :key="s.indexCode" class="index-cell">
          <div class="index-info">
            <span class="index-name">{{ s.indexName }}</span>
            <span class="num index-close" :class="toneClass(s.changePct)">{{ fmtMoney(s.points[s.points.length - 1]?.close) }}</span>
            <span class="num" :class="toneClass(s.changePct)">{{ fmtPct(s.changePct) }}</span>
            <MetricTip v-if="indexQuoteMap.get(s.indexCode)?.amount" metric="amount">
              <span class="num index-amount">
                <span class="tip-term">额</span> {{ fmtAmountYi(indexQuoteMap.get(s.indexCode)!.amount) }}
              </span>
            </MetricTip>
            <MetricTip v-if="indexQuoteMap.get(s.indexCode)?.turnoverRate" metric="turnover">
              <span class="num index-amount">
                <span class="tip-term">换手</span> {{ fmtNum(indexQuoteMap.get(s.indexCode)!.turnoverRate, 2) }}%
              </span>
            </MetricTip>
            <MetricTip v-if="indexQuoteMap.get(s.indexCode)?.amplitude" metric="amplitude">
              <span class="num index-amount">
                <span class="tip-term">振幅</span> {{ fmtNum(indexQuoteMap.get(s.indexCode)!.amplitude, 2) }}%
              </span>
            </MetricTip>
            <MetricTip v-if="volumeLevel(indexQuoteMap.get(s.indexCode)?.volumeRatio)" metric="volumeRatio">
              <span
                class="vol-tag num"
                :class="volumeLevel(indexQuoteMap.get(s.indexCode)!.volumeRatio)!.cls"
              >
                <span class="tip-term">量比</span> {{ fmtNum(indexQuoteMap.get(s.indexCode)!.volumeRatio) }}
              </span>
            </MetricTip>
            <span class="index-range num">近 60 日</span>
          </div>
          <div class="index-spark" @click="goIndexDetail">
            <EChart :option="sparkOption(s)" :height="64" />
          </div>
        </div>
      </div>
      <p v-else class="panel-note">暂无指数数据，可点击「同步数据」抓取。</p>
    </section>

    <!-- 重叠押注：同一只股票被多只基金重仓 -->
    <section v-if="overlap.length" class="panel overlap-panel">
      <h2 class="panel-title">重叠押注</h2>
      <p class="panel-note">同一只股票被多只持仓基金重仓。合计穿透占比越高，说明资产分散的效果越弱。</p>
      <div class="overlap-list">
        <div v-for="o in overlap" :key="o.stockCode" class="overlap-row">
          <div class="ov-main">
            <b>{{ o.stockName }}</b>
            <span class="num ov-code">{{ o.stockCode }}</span>
            <span v-if="o.industry" class="ov-ind">{{ o.industry }}</span>
          </div>
          <span class="ov-funds">{{ o.fundCount }} 只基金 · {{ o.funds.join('、') }}</span>
          <span class="num ov-pct">{{ o.weightPct }}%</span>
        </div>
      </div>
    </section>

    <!-- 行业分布 + 持仓收益排行 -->
    <div class="two-col">
      <section class="panel">
        <h2 class="panel-title">组合行业分布</h2>
        <p class="panel-note" v-if="data?.industry">{{ data.industry.coverageNote }}</p>
        <EChart v-if="(data?.industry.byIndustry ?? []).length" :option="industryOption" :height="250" />
        <p v-else class="panel-note">暂无穿透数据。</p>
      </section>

      <section class="panel">
        <h2 class="panel-title">持仓累计收益</h2>
        <EChart v-if="positions.length" :option="returnsOption" :height="250" />
        <p v-else class="panel-note">暂无持仓。</p>
      </section>
    </div>

    <!-- 持仓明细 -->
    <section class="panel">
      <h2 class="panel-title">持仓明细</h2>
      <el-table v-if="!isMobile && positions.length" :data="positions" @row-click="openRow" class="pos-table">
        <el-table-column label="基金" min-width="180">
          <template #default="{ row }">
            <router-link class="fund-link" :to="{ name: 'fund-detail', params: { code: row.fundCode } }">
              <b>
                {{ row.fundName }}
                <el-tag :type="row.navStatus === 'confirmed' ? 'success' : 'info'" size="small" effect="plain" disable-transitions>
                  {{ row.navStatus === 'confirmed' ? '已公布' : '待公布' }}
                </el-tag>
              </b>
              <span class="fund-code num">{{ row.fundCode }}</span>
            </router-link>
          </template>
        </el-table-column>
        <el-table-column label="市值" min-width="110" align="right">
          <template #default="{ row }"><span class="num">¥{{ fmtMoney(row.marketValue) }}</span></template>
        </el-table-column>
        <el-table-column label="成本" min-width="110" align="right">
          <template #default="{ row }"><span class="num dim">¥{{ fmtMoney(row.costBasis) }}</span></template>
        </el-table-column>
        <el-table-column label="当日涨跌" min-width="100" align="right">
          <template #default="{ row }">
            <span class="num" :class="toneClass(row.dailyReturnPct)">{{ fmtPct(row.dailyReturnPct) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="盘中估算" min-width="110" align="right">
          <template #default="{ row }">
            <span
              v-if="intradayMap.get(row.fundCode)?.estChangePct"
              class="num"
              :class="toneClass(intradayMap.get(row.fundCode)!.estChangePct)"
              :title="`覆盖率 ${intradayMap.get(row.fundCode)!.coveragePct ?? '--'}%，按前十大重仓股估算`"
            >
              {{ fmtPct(intradayMap.get(row.fundCode)!.estChangePct) }}
            </span>
            <span v-else class="dim">--</span>
          </template>
        </el-table-column>
        <el-table-column label="当日盈亏" min-width="100" align="right">
          <template #default="{ row }">
            <span class="num" :class="toneClass(row.dayProfit)">{{ fmtMoney(row.dayProfit) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="累计收益" min-width="120" align="right">
          <template #default="{ row }">
            <span class="num" :class="toneClass(row.totalReturnPct)">{{ fmtMoney(row.totalReturn) }}（{{ fmtPct(row.totalReturnPct) }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="净值日期" width="100" align="right">
          <template #default="{ row }"><span class="dim num">{{ fmtDate(row.navDate) }}</span></template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && positions.length"
        :items="positions"
        row-key="fundCode"
        :primary="(r) => r.fundName"
        :secondary="(r) => r.fundCode"
        clickable
        :fields="[
          { label: '市值', value: (r) => '¥' + fmtMoney(r.marketValue) },
          { label: '成本', value: (r) => '¥' + fmtMoney(r.costBasis) },
          { label: '当日涨跌', value: (r) => fmtPct(r.dailyReturnPct), tone: (r) => toneClass(r.dailyReturnPct) },
          { label: '当日盈亏', value: (r) => fmtMoney(r.dayProfit), tone: (r) => toneClass(r.dayProfit) },
          {
            label: '累计收益',
            value: (r) => `${fmtMoney(r.totalReturn)}（${fmtPct(r.totalReturnPct)}）`,
            tone: (r) => toneClass(r.totalReturnPct),
            full: true,
          },
          { label: '净值日期', value: (r) => (r.navStatus === 'confirmed' ? fmtDate(r.navDate) : `${fmtDate(r.navDate)}（待公布）`), full: true },
        ]"
        @row-click="openRow"
      />
      <el-empty v-else description="还没有持仓，去「持仓与流水」录入第一笔交易吧">
        <el-button type="primary" @click="router.push({ name: 'holdings' })">去录入</el-button>
      </el-empty>
    </section>

    <div class="two-col">
      <!-- 最近信号 -->
      <section class="panel">
        <h2 class="panel-title">最近信号</h2>
        <ul v-if="(data?.recentEvents ?? []).length" class="events">
          <li v-for="e in data!.recentEvents" :key="e.id" class="event" :class="{ entered: e.state === 'entered' }">
            <span class="event-dot" aria-hidden="true"></span>
            <div class="event-body">
              <p class="event-line">
                <b class="num">{{ e.fundCode }}</b>
                {{ METRIC_LABEL[e.metric] }}
                <template v-if="e.state === 'entered'">触发</template>
                <template v-else>已回到线内</template>
                <span class="dim">（{{ fmtDate(e.metricDate) }}）</span>
              </p>
              <p class="event-meta dim num">
                当时值 {{ e.payload?.value ?? '--' }} / 阈值 {{ e.payload?.threshold ?? '--' }} · {{ fmtDateTime(e.triggeredAt) }}
              </p>
            </div>
          </li>
        </ul>
        <p v-else class="panel-note">暂无触发记录。灯不亮，就是最好的消息。</p>
      </section>

      <!-- 口径说明 -->
      <section class="panel">
        <h2 class="panel-title">数据口径</h2>
        <ul class="about">
          <li>净值为<b>收盘数据</b>，当前展示 {{ fmtDate(data?.dataFreshness.fundNavAsOf) }}，不是盘中实时估值。</li>
          <li>盘中估算按<b>季报前十大重仓股</b>的实时涨跌推算，只覆盖已披露的持仓；基金公司收盘后公布的净值才是最终值。</li>
          <li>持仓与成本由<b>交易流水投影</b>计算（移动加权平均），可由流水重建。</li>
          <li>行业分布基于<b>季报披露的前十大重仓股</b>穿透，存在披露滞后。</li>
          <li>提醒只表示「越过阈值」，<b>不构成买卖建议</b>，决策由你自己做。</li>
        </ul>
        <p class="panel-note" v-if="data?.dataFreshness.lastSyncAt">
          最近同步：{{ fmtDateTime(data.dataFreshness.lastSyncAt) }}
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
  margin-bottom: 14px;
}

.stat { display: flex; flex-direction: column; gap: 3px; }
.stat-label { font-size: 12px; color: var(--ink-dim); }
.stat-value { font-size: 30px; font-weight: 700; line-height: 1.25; }
.stat-sub { font-size: 12px; color: var(--ink-faint); }

/* 盘中估算条 */
.intraday-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 14px;
  padding: 14px 18px;
}
.ib-main { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.ib-label { font-size: 13px; color: var(--ink-dim); }
.ib-value { font-size: 24px; font-weight: 700; }
.ib-meta { font-size: 12px; color: var(--ink-faint); }
.ib-side { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.ib-time { font-size: 12px; color: var(--ink-dim); }
.ib-note { font-size: 11px; color: var(--ink-faint); }

.portfolio-panel { margin-bottom: 0; }
.chart-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 8px; flex-wrap: wrap; }
.chart-head-title { display: flex; align-items: baseline; gap: 12px; }
.chart-head-title .panel-title { margin: 0; }
.chart-note { font-size: 12px; color: var(--ink-faint); }
.xirr-note { margin-left: 6px; }
.xirr-note b { font-weight: 600; }
.range-wrap { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.range-chip { font-size: 12px; color: var(--ink-dim); padding: 4px 10px; background: var(--panel-2); border-radius: 999px; white-space: nowrap; }
.range-chip b { font-weight: 600; }

/* 收益归因 */
.attr-list { list-style: none; margin: 14px 0 0; padding: 0; display: flex; flex-direction: column; gap: 11px; }
.attr-row { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; align-items: center; }
.attr-name { grid-column: 1; grid-row: 1; font-size: 13px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.attr-amt { grid-column: 2; grid-row: 1; text-align: right; font-size: 13px; font-weight: 600; }
.attr-track { grid-column: 1 / -1; grid-row: 2; height: 8px; background: var(--panel-2); border-radius: 4px; overflow: hidden; }
.attr-fill { height: 100%; border-radius: 4px; transition: width 0.5s ease; }
.attr-fill.pos { background: var(--up); }
.attr-fill.neg { background: var(--down); }

/* 大类资产 */
.asset-stack { display: flex; height: 14px; border-radius: 7px; overflow: hidden; gap: 2px; background: var(--panel-2); margin: 18px 0 16px; }
.asset-seg { height: 100%; }
.seg-equity { background: #2e5be6; }
.seg-index { background: #0ea5a0; }
.seg-hybrid { background: #f5a623; }
.seg-bond { background: #8e7ce8; }
.seg-money { background: #2fa46c; }
.seg-other { background: #8a94a8; }
.asset-legend { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 9px; }
.asset-legend li { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.asset-legend .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.asset-name { color: var(--ink); }
.asset-pct { margin-left: auto; font-weight: 600; }
.asset-val { color: var(--ink-faint); font-size: 12px; min-width: 92px; text-align: right; }

/* 月度收益热力图 */
.heat { display: flex; flex-direction: column; gap: 4px; margin-top: 16px; }
.heat-row { display: grid; grid-template-columns: 40px repeat(12, 1fr); gap: 4px; align-items: center; }
.heat-year { font-size: 11px; color: var(--ink-faint); }
.heat-cell { height: 26px; border-radius: 5px; display: grid; place-items: center; font-size: 10px; color: var(--ink-dim); background: var(--panel-2); }
.heat-cell.empty { background: #f7f9fc; }
.heat-cell.strong { color: #fff; }
.heat-cell.axis { background: transparent; height: 16px; color: var(--ink-faint); }

/* 重叠押注 */
.overlap-panel { margin-bottom: 14px; }
.overlap-list { display: flex; flex-direction: column; max-height: 352px; overflow-y: auto; margin-top: 6px; }
.overlap-row { display: grid; grid-template-columns: 190px 1fr 60px; gap: 12px; align-items: center; padding: 9px 0; border-bottom: 1px solid var(--line); }
.overlap-row:last-child { border-bottom: none; }
.ov-main { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.ov-main b { font-size: 13px; white-space: nowrap; }
.ov-code { font-size: 11px; color: var(--ink-faint); }
.ov-ind { font-size: 11px; color: var(--ink-dim); background: var(--panel-2); padding: 1px 7px; border-radius: 999px; white-space: nowrap; }
.ov-funds { font-size: 12px; color: var(--ink-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ov-pct { text-align: right; font-size: 14px; font-weight: 600; color: var(--ink); }

.lamp-band { margin-bottom: 14px; }
.band-head { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
.band-head .panel-title { margin: 0; }
.band-status { flex: 1; font-size: 13px; color: var(--ink-dim); }
.band-status.lit { color: var(--signal-strong); font-weight: 600; }

.lamp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}

.index-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
}

.index-cell {
  background: var(--panel-2);
  border-radius: var(--radius);
  padding: 12px 14px 8px;
}

.index-info { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; }
.index-name { font-size: 12px; color: var(--ink-dim); }
.index-close { font-size: 17px; font-weight: 600; }
.index-range { font-size: 10px; color: var(--ink-faint); margin-left: auto; }
.index-amount { font-size: 11px; color: var(--ink-dim); }

/* 放量标签：琥珀只属于显著放量（有信号），普通放量用交互蓝，缩量用绿色降调 */
.vol-tag { font-size: 10px; padding: 1px 6px; border-radius: 6px; white-space: nowrap; }
.vol-high { background: var(--signal-soft); color: var(--signal-strong); font-weight: 650; }
.vol-up { background: var(--accent-soft); color: var(--accent); }
.vol-flat { color: var(--ink-dim); }
.vol-low { background: var(--down-soft); color: var(--down); }

.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin: 14px 0;
}

.pos-table { cursor: pointer; }
.fund-link { color: var(--ink); text-decoration: none; display: flex; flex-direction: column; }
.fund-link:hover b { color: var(--accent); }
.fund-code { font-size: 11px; color: var(--ink-faint); }
.dim { color: var(--ink-dim); }

.events { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.event { display: flex; gap: 10px; align-items: flex-start; }
.event-dot {
  width: 7px; height: 7px; border-radius: 50%;
  background: var(--ink-faint); margin-top: 8px; flex-shrink: 0;
}
.event.entered .event-dot { background: var(--signal); }
.event-line { margin: 0; font-size: 13px; }
.event-line b { font-family: var(--font-num); }
.event-meta { margin: 0; font-size: 11px; }
.event-body .dim { color: var(--ink-dim); }

.about { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.about li { font-size: 13px; color: var(--ink-dim); }
.about b { color: var(--ink); font-weight: 600; }

@media (max-width: 1000px) {
  .stats { grid-template-columns: repeat(2, 1fr); }
  .two-col { grid-template-columns: minmax(0, 1fr); }
  .index-grid { grid-template-columns: repeat(2, 1fr); }
  .overlap-row { grid-template-columns: 1fr 60px; gap: 4px 12px; }
  .ov-main { grid-column: 1; }
  .ov-funds { grid-column: 1 / -1; }
  .ov-pct { grid-column: 2; grid-row: 1; }
}

@media (max-width: 768px) {
  .stats { gap: 10px; margin-bottom: 12px; }
  .stat { padding: 13px 12px; }
  .stat-value { font-size: 21px; }
  .intraday-bar { padding: 12px 13px; gap: 10px; }
  .ib-main { gap: 8px; }
  .ib-value { font-size: 20px; }
  .ib-side { align-items: flex-start; }

  .chart-head { gap: 8px; }
  .chart-head-title { flex-wrap: wrap; gap: 4px 10px; }
  .chart-note { font-size: 11px; }
  .range-wrap { gap: 8px; }
  .range-chip { font-size: 11px; padding: 3px 8px; }

  /* 月度热力图在窄屏内横向滚动，保证每个格子仍可读 */
  .heat-scroll { overflow-x: auto; margin: 12px -4px 0; padding: 0 4px 4px; -webkit-overflow-scrolling: touch; }
  .heat { min-width: 520px; margin-top: 0; }

  .band-head { flex-wrap: wrap; gap: 6px 12px; }
  .band-status { order: 3; flex-basis: 100%; }
  .lamp-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }

  .index-cell { padding: 10px 12px 6px; }
  .index-close { font-size: 15px; }
  .index-range { display: none; }

  .two-col { gap: 12px; margin: 12px 0; }
  .panel-note { font-size: 11px; }
}

/* 市场情绪氛围条 */
.sentiment-bar { display: flex; gap: 18px 28px; align-items: center; flex-wrap: wrap; }
.sb-main { display: flex; align-items: baseline; gap: 10px; }
.sb-label { font-size: 13px; color: var(--ink-dim); }
.sb-score { font-size: 34px; font-weight: 700; line-height: 1; }
.sb-level { font-size: 14px; font-weight: 600; }
.sb-date { font-size: 12px; color: var(--ink-faint); }
.sb-comps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; min-width: 240px; }
.sb-comps li { display: grid; grid-template-columns: auto 96px auto; gap: 8px; align-items: center; }
.sb-comp-label { font-size: 12px; color: var(--ink-dim); white-space: nowrap; }
.sb-comp-track { display: block; height: 6px; border-radius: 3px; background: var(--panel-dim, rgba(0, 0, 0, 0.06)); overflow: hidden; }
.sb-comp-fill { display: block; height: 100%; border-radius: 3px; }
.sb-comp-value { font-size: 12px; color: var(--ink-dim); }
.sb-chart { flex: 1 1 180px; min-width: 180px; }
.sb-note { display: block; margin-top: 4px; font-size: 11px; color: var(--ink-faint); }

/* 股债性价比条：布局与情绪条同构 */
.valuation-bar { display: flex; gap: 18px 28px; align-items: center; flex-wrap: wrap; }
.vb-main { display: flex; align-items: baseline; gap: 10px; }
.vb-erp { font-size: 34px; font-weight: 700; line-height: 1; color: var(--ink-deep); }
.vb-erp small { font-size: 13px; font-weight: 500; color: var(--ink-faint); margin-left: 2px; }
.vb-level { font-size: 14px; font-weight: 600; color: var(--ink-dim); }
.vb-level.vb-high { background: var(--signal-soft); color: var(--signal-strong); padding: 1px 8px; border-radius: 8px; }
.vb-level.vb-low { background: var(--down-soft); color: var(--down); padding: 1px 8px; border-radius: 8px; }
.vb-facts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; min-width: 200px; }
.vb-facts li { display: grid; grid-template-columns: auto auto; gap: 10px; align-items: baseline; justify-content: space-between; }

@media (max-width: 768px) {
  .sentiment-bar { gap: 12px; }
  .sb-main { flex-basis: 100%; }
  .sb-comps { flex-basis: 100%; min-width: 0; }
  .sb-chart { flex-basis: 100%; }
  .valuation-bar { gap: 12px; }
  .vb-main { flex-basis: 100%; }
  .vb-facts { flex-basis: 100%; min-width: 0; flex-direction: row; gap: 16px; }
}
</style>
