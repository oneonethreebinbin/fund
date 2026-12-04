<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { ElMessageBox } from 'element-plus/es/components/message-box/index';
import { Plus, Upload, Download } from '@element-plus/icons-vue';
import { api } from '@/api';
import type { ConcentrationDTO, FundDTO, FundProfileDTO, HoldingsSummaryDTO, PortfolioAnalyticsDTO, TransactionDTO } from '@/api/types';
import { fmtMoney, fmtPct, fmtDate, toneClass, TX_TYPE_LABEL, FUND_TYPE_LABEL } from '@/utils/format';
import { nextTradingDate } from '@/utils/tradingTime';
import DataCards from '@/components/DataCards.vue';
import { useIsMobile } from '@/composables/useIsMobile';

const router = useRouter();
const isMobile = useIsMobile();
const loading = ref(true);
const summary = ref<HoldingsSummaryDTO | null>(null);
const concentration = ref<ConcentrationDTO | null>(null);
const funds = ref<FundDTO[]>([]);
const analysis = ref<PortfolioAnalyticsDTO | null>(null);

const txLoading = ref(false);
const txs = ref<TransactionDTO[]>([]);
const txTotal = ref(0);
const txQuery = reactive({ page: 1, pageSize: 10, fundCode: '' });

/* 多账户：'__all__' 代表全部账户合计 */
const accounts = ref<{ accountId: string; count: string }[]>([]);
const currentAccount = ref('__all__');
const accountParam = () => (currentAccount.value === '__all__' ? undefined : currentAccount.value);

/* CSV 导入 */
const importVisible = ref(false);
const importText = ref('');
const importing = ref(false);
const importResult = ref<{ inserted: number; failed: { index: number; message: string }[] } | null>(null);

// 录入表单
const dialogVisible = ref(false);
const submitting = ref(false);
const form = reactive({
  fundCode: '',
  type: 'buy',
  shares: undefined as number | undefined,
  amount: undefined as number | undefined,
  fee: 0,
  tradeDate: new Date().toISOString().slice(0, 10),
  afterCutoff: false,
  accountId: 'default',
  note: '',
});

const typeLabel = computed(() => TX_TYPE_LABEL[form.type] ?? '交易');
/** 正在修正的流水 id；为 null 表示新增 */
const editingId = ref<number | null>(null);

/** 净值确认日：15:00 后提交顺延到下一交易日，其余按交易日期当天 */
const confirmDate = computed(() =>
  form.tradeDate ? (form.afterCutoff ? nextTradingDate(form.tradeDate) : form.tradeDate) : ''
);

/* ---------- 添加基金（拉取天天基金档案并回填净值） ---------- */
const addVisible = ref(false);
const addCode = ref('');
const addProfile = ref<FundProfileDTO | null>(null);
const lookingUp = ref(false);
const adding = ref(false);
let lookupTimer: ReturnType<typeof setTimeout> | undefined;

const addCodeValid = computed(() => /^\d{6}$/.test(addCode.value.trim()));

function openAddFund() {
  addCode.value = '';
  addProfile.value = null;
  addVisible.value = true;
}

watch(addCode, (v) => {
  addProfile.value = null;
  if (lookupTimer) clearTimeout(lookupTimer);
  const code = v.trim();
  if (!/^\d{6}$/.test(code)) return;
  // 输满 6 位代码后自动查询档案，给用户确认机会
  lookupTimer = setTimeout(async () => {
    lookingUp.value = true;
    try {
      addProfile.value = await api.lookupFund(code);
    } catch {
      /* 查不到的提示由 request 统一弹出 */
    } finally {
      lookingUp.value = false;
    }
  }, 400);
});

async function submitAddFund() {
  const code = addCode.value.trim();
  if (!addProfile.value) return ElMessage.warning('请先输入 6 位基金代码，等待档案查询完成');
  adding.value = true;
  try {
    const r = await api.addFund(code);
    const navText = r.navCount ? `回填净值 ${r.navCount} 天` : '净值将由每日同步任务补齐';
    ElMessage.success(`已添加 ${r.fund.name}，${navText}`);
    addVisible.value = false;
    await Promise.all([load(), loadTxs()]);
  } finally {
    adding.value = false;
  }
}

async function load() {
  loading.value = true;
  try {
    const account = accountParam();
    const [s, c, f, a, acc] = await Promise.all([
      api.holdingsSummary(account),
      api.concentration(account),
      api.funds(),
      api.analysisOverview(),
      api.accounts(),
    ]);
    summary.value = s;
    concentration.value = c;
    funds.value = f;
    analysis.value = a;
    accounts.value = acc;
  } finally {
    loading.value = false;
  }
}

/** 切换账户：汇总与集中度按账户重算，流水同步筛选 */
async function changeAccount() {
  loading.value = true;
  try {
    const account = accountParam();
    const [s, c] = await Promise.all([api.holdingsSummary(account), api.concentration(account)]);
    summary.value = s;
    concentration.value = c;
  } finally {
    loading.value = false;
  }
  txQuery.page = 1;
  await loadTxs();
}

async function loadTxs() {
  txLoading.value = true;
  try {
    const res = await api.transactions({
      page: txQuery.page,
      pageSize: txQuery.pageSize,
      fundCode: txQuery.fundCode || undefined,
      accountId: accountParam(),
    });
    txs.value = res.items;
    txTotal.value = res.total;
  } finally {
    txLoading.value = false;
  }
}

function openDialog() {
  editingId.value = null;
  form.fundCode = '';
  form.type = 'buy';
  form.shares = undefined;
  form.amount = undefined;
  form.fee = 0;
  form.tradeDate = new Date().toISOString().slice(0, 10);
  form.afterCutoff = false;
  form.accountId = currentAccount.value === '__all__' ? 'default' : currentAccount.value;
  form.note = '';
  dialogVisible.value = true;
}

async function submitTx() {
  if (!form.fundCode) return ElMessage.warning('请选择基金');
  if (form.type !== 'cash_dividend' && (!form.shares || form.shares <= 0)) return ElMessage.warning('请输入份额（须大于 0）');
  if (form.type === 'cash_dividend' && (!form.amount || form.amount <= 0)) return ElMessage.warning('请输入分红金额（须大于 0）');
  if (form.type !== 'reinvest_dividend' && (form.amount === undefined || form.amount < 0)) return ElMessage.warning('请输入金额');
  if (!form.tradeDate) return ElMessage.warning('请选择交易日期');
  if (form.type === 'sell') {
    const pos = summary.value?.positions.find((p) => p.fundCode === form.fundCode);
    if (pos && form.shares! > Number(pos.shares)) {
      return ElMessage.warning(`赎回份额超过当前持仓（${pos.shares}），请核对`);
    }
  }
  submitting.value = true;
  try {
    const payload = {
      fundCode: form.fundCode,
      type: form.type,
      shares: form.shares ?? 0,
      amount: form.amount ?? 0,
      fee: form.fee || 0,
      tradeDate: form.tradeDate,
      // 修正时不再传 afterCutoff：后端也只按填写的日期落库，避免二次顺延
      afterCutoff: editingId.value ? undefined : (form.afterCutoff || undefined),
      accountId: form.accountId.trim() || 'default',
      note: form.note || undefined,
    };
    if (editingId.value) {
      await api.updateTransaction(editingId.value, payload);
      ElMessage.success('流水已修正');
    } else {
      await api.createTransaction(payload);
      ElMessage.success(`${typeLabel.value}流水已录入`);
    }
    dialogVisible.value = false;
    editingId.value = null;
    await Promise.all([load(), loadTxs()]);
  } finally {
    submitting.value = false;
  }
}

/** 打开修正表单：把这条流水预填到录入表单，保存时走 PATCH 覆盖（可改日期等） */
function openEdit(row: TransactionDTO) {
  editingId.value = row.id;
  form.fundCode = row.fundCode;
  form.type = row.type;
  form.shares = Number(row.shares);
  form.amount = Number(row.amount);
  form.fee = Number(row.fee);
  form.tradeDate = row.tradeDate;
  form.afterCutoff = false;
  form.accountId = row.accountId;
  form.note = row.note ?? '';
  dialogVisible.value = true;
}

/** 删除流水（软删除，二次确认；删除后从列表与统计中移除，记录保留可恢复） */
async function removeTx(row: TransactionDTO) {
  try {
    await ElMessageBox.confirm('删除后该流水将从持仓与收益统计中移除（记录保留、可恢复），确定删除？', '删除流水', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return; // 用户取消
  }
  await api.deleteTransaction(row.id);
  ElMessage.success('流水已删除');
  await Promise.all([load(), loadTxs()]);
}

const totalIndustry = computed(() => concentration.value?.byIndustry ?? []);
const maxIndustryWeight = computed(() => Math.max(...totalIndustry.value.map((i) => Number(i.weight)), 1));

/* ---------- CSV 导入导出 ---------- */
async function exportCsv() {
  try {
    await api.exportTransactions();
    ElMessage.success('流水已导出为 CSV');
  } catch {
    ElMessage.error('导出失败，请稍后重试');
  }
}

/** 简易 CSV 解析：支持引号包裹、双引号转义、CRLF */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else if (ch !== '\r') cur += ch;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const TYPE_FROM_TEXT: Record<string, string> = {
  申购: 'buy', 买入: 'buy', buy: 'buy',
  赎回: 'sell', 卖出: 'sell', sell: 'sell',
  现金分红: 'cash_dividend', cash_dividend: 'cash_dividend',
  红利再投: 'reinvest_dividend', reinvest_dividend: 'reinvest_dividend',
};

function openImport() {
  importText.value = '';
  importResult.value = null;
  importVisible.value = true;
}

function onCsvFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    importText.value = String(reader.result ?? '');
  };
  reader.readAsText(file, 'utf-8');
}

async function doImport() {
  const rows = parseCsv(importText.value);
  if (!rows.length) return ElMessage.warning('没有可解析的内容');
  // 首行是表头（含"日期"或"基金代码"）则跳过
  const start = /日期|基金代码/.test(rows[0]!.join(',')) ? 1 : 0;
  const items: {
    fundCode: string; type: string; shares: number; amount: number; fee: number;
    tradeDate: string; accountId?: string; note?: string;
  }[] = [];
  const bad: { index: number; message: string }[] = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i]!;
    const [date, code, , typeText, shares, amount, fee, account, note] = r;
    const type = TYPE_FROM_TEXT[(typeText ?? '').trim()];
    const sharesNum = Number(shares);
    const amountNum = Number(amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test((date ?? '').trim())) {
      bad.push({ index: i - start, message: `第 ${i + 1} 行日期格式应为 YYYY-MM-DD` });
      continue;
    }
    if (!/^\d{6}$/.test((code ?? '').trim())) {
      bad.push({ index: i - start, message: `第 ${i + 1} 行基金代码应为 6 位数字` });
      continue;
    }
    if (!type) {
      bad.push({ index: i - start, message: `第 ${i + 1} 行类型无法识别（申购/赎回/现金分红/红利再投）` });
      continue;
    }
    const sharesOk = Number.isFinite(sharesNum) && sharesNum > 0;
    const amountOk = Number.isFinite(amountNum) && amountNum >= 0;
    // 各类型必填项不同（与后端 createTransactionSchema 一致）：
    // 现金分红没有份额（导出文件里就是 0），红利再投没有成交金额。
    let rowShares = sharesNum;
    let rowAmount = amountNum;
    if (type === 'cash_dividend') {
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        bad.push({ index: i - start, message: `第 ${i + 1} 行分红金额应为正数` });
        continue;
      }
      rowShares = sharesOk ? sharesNum : 0;
    } else if (type === 'reinvest_dividend') {
      if (!sharesOk) {
        bad.push({ index: i - start, message: `第 ${i + 1} 行份额无效` });
        continue;
      }
      rowAmount = Number.isFinite(amountNum) && amountNum > 0 ? amountNum : 0;
    } else {
      if (!sharesOk) {
        bad.push({ index: i - start, message: `第 ${i + 1} 行份额无效` });
        continue;
      }
      if (!amountOk) {
        bad.push({ index: i - start, message: `第 ${i + 1} 行金额无效` });
        continue;
      }
    }
    items.push({
      tradeDate: date!.trim(),
      fundCode: code!.trim(),
      type,
      shares: rowShares,
      amount: rowAmount,
      fee: Number.isFinite(Number(fee)) ? Math.max(0, Number(fee)) : 0,
      accountId: (account ?? '').trim() || 'default',
      note: (note ?? '').trim() || undefined,
    });
  }
  if (!items.length) {
    importResult.value = { inserted: 0, failed: bad };
    return ElMessage.error('没有通过校验的条目');
  }
  importing.value = true;
  try {
    const res = await api.importTransactions(items);
    importResult.value = { inserted: res.inserted, failed: [...bad, ...res.failed] };
    if (res.inserted > 0) {
      ElMessage.success(`已导入 ${res.inserted} 条流水`);
      importVisible.value = false;
      await Promise.all([load(), loadTxs()]);
    } else {
      ElMessage.error('全部条目导入失败，请检查内容');
    }
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : '导入失败');
  } finally {
    importing.value = false;
  }
}

/* 基金相关度矩阵 */
const corr = computed(() => analysis.value?.correlation ?? { codes: [], names: [], matrix: [] });
/** 矩阵标签：去掉公司前缀与类型后缀，只留可区分的核心词 */
function corrLabel(n: string): string {
  let s = n.replace(/^(易方达|招商|华夏|南方|嘉实|富国|广发|汇添富|中欧|景顺长城|交银|工银|银华|兴全|博时)/, '');
  for (let i = 0; i < 3; i++) {
    const t = s.replace(/(指数\(LOF\)[AC]?|指数|股票|混合|债券|联接|LOF)$/i, '');
    if (t === s) break;
    s = t;
  }
  if (!s) return n.slice(0, 5);
  return s.length > 6 ? `${s.slice(0, 6)}…` : s;
}
function corrStyle(v: string | null) {
  if (v === null) return {};
  const n = Number(v);
  const alpha = (x: number) => Math.min(0.8, 0.09 + x * 0.72);
  if (n >= 0) return { background: `rgba(229,72,77,${alpha(n)})`, color: n > 0.55 ? '#fff' : 'var(--ink)' };
  return { background: `rgba(47,164,108,${alpha(-n)})`, color: -n > 0.55 ? '#fff' : 'var(--ink)' };
}
const corrPairs = computed(() => {
  const m = corr.value.matrix;
  const names = corr.value.names;
  const out: { label: string; value: number }[] = [];
  for (let i = 0; i < m.length; i++) {
    for (let j = i + 1; j < m.length; j++) {
      const v = m[i]?.[j];
      if (v === null || v === undefined) continue;
      out.push({ label: `${corrLabel(names[i]!)} × ${corrLabel(names[j]!)}`, value: Number(v) });
    }
  }
  return out.sort((a, b) => b.value - a.value).slice(0, 6);
});

function openRow(row: { fundCode: string }) {
  goDetail(row.fundCode);
}

function goDetail(code: string) {
  router.push({ name: 'fund-detail', params: { code } });
}

onMounted(async () => {
  await load();
  await loadTxs();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2 class="page-title">持仓与流水</h2>
        <p class="page-sub">持仓由交易流水投影计算，录入一笔，全表即更新</p>
      </div>
      <div class="head-btns">
        <el-button @click="openAddFund">添加基金</el-button>
        <el-button type="primary" :icon="Plus" @click="openDialog">录入交易流水</el-button>
      </div>
    </div>

    <!-- 账户维度 -->
    <section class="panel account-bar">
      <div class="acc-left">
        <h3 class="panel-title">账户口径</h3>
        <p class="panel-note">汇总、集中度与流水都按所选账户统计；选「全部账户」为合计。</p>
      </div>
      <div class="head-actions">
        <el-select v-model="currentAccount" size="default" class="acc-select" :teleported="false" @change="changeAccount">
          <el-option label="全部账户" value="__all__" />
          <el-option
            v-for="a in accounts"
            :key="a.accountId"
            :label="`${a.accountId}（${a.count} 笔）`"
            :value="a.accountId"
          />
        </el-select>
        <el-button :icon="Upload" @click="openImport">导入 CSV</el-button>
        <el-button :icon="Download" @click="exportCsv">导出 CSV</el-button>
      </div>
    </section>

    <!-- 汇总 -->
    <section class="stats" v-if="summary">
      <div class="panel stat">
        <span class="stat-label">持仓市值</span>
        <span class="stat-value num">¥{{ fmtMoney(summary.totalValue) }}</span>
        <span class="stat-sub">成本 ¥{{ fmtMoney(summary.totalCost) }}</span>
      </div>
      <div class="panel stat">
        <span class="stat-label">累计收益</span>
        <span class="stat-value num" :class="toneClass(summary.totalReturnPct)">{{ fmtMoney(summary.totalReturn) }}</span>
        <span class="stat-sub" :class="toneClass(summary.totalReturnPct)">
          {{ fmtPct(summary.totalReturnPct) }} · 累计投入 ¥{{ fmtMoney(summary.totalInvested) }}
        </span>
      </div>
      <div class="panel stat">
        <span class="stat-label">当日盈亏</span>
        <span class="stat-value num" :class="toneClass(summary.dayProfit)">{{ fmtMoney(summary.dayProfit) }}</span>
        <span class="stat-sub">按最新净值日涨跌估算</span>
      </div>
      <div class="panel stat">
        <span class="stat-label">持仓只数</span>
        <span class="stat-value num">{{ summary.positions.length }}</span>
        <span class="stat-sub">净值截至 {{ fmtDate(summary.asOfDate) }}</span>
      </div>
    </section>

    <!-- 持仓表 -->
    <section class="panel" v-loading="loading">
      <h3 class="panel-title">当前持仓</h3>
      <el-table v-if="!isMobile && summary?.positions.length" :data="summary.positions" @row-click="openRow">
        <el-table-column label="基金" min-width="180">
          <template #default="{ row }">
            <router-link class="fund-link" :to="{ name: 'fund-detail', params: { code: row.fundCode } }">
              <b>
                {{ row.fundName }}
                <el-tag :type="row.navStatus === 'confirmed' ? 'success' : 'info'" size="small" effect="plain" disable-transitions>
                  {{ row.navStatus === 'confirmed' ? '已公布' : '待公布' }}
                </el-tag>
              </b>
              <span class="fund-code num">{{ row.fundCode }} · {{ FUND_TYPE_LABEL[row.fundType] }}</span>
            </router-link>
          </template>
        </el-table-column>
        <el-table-column label="份额" min-width="100" align="right">
          <template #default="{ row }"><span class="num">{{ fmtMoney(row.shares) }}</span></template>
        </el-table-column>
        <el-table-column label="成本" min-width="110" align="right">
          <template #default="{ row }"><span class="num dim">¥{{ fmtMoney(row.costBasis) }}</span></template>
        </el-table-column>
        <el-table-column label="最新净值" min-width="100" align="right">
          <template #default="{ row }">
            <span class="num">{{ row.latestNav ?? '--' }}</span>
            <span class="num sub" :class="toneClass(row.dailyReturnPct)"> {{ fmtPct(row.dailyReturnPct) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="当日涨跌" min-width="90" align="right">
          <template #default="{ row }"><span class="num" :class="toneClass(row.dailyReturnPct)">{{ fmtPct(row.dailyReturnPct) }}</span></template>
        </el-table-column>
        <el-table-column label="当日盈亏" min-width="100" align="right">
          <template #default="{ row }"><span class="num" :class="toneClass(row.dayProfit)">{{ fmtMoney(row.dayProfit) }}</span></template>
        </el-table-column>
        <el-table-column label="市值" min-width="110" align="right">
          <template #default="{ row }"><span class="num">¥{{ fmtMoney(row.marketValue) }}</span></template>
        </el-table-column>
        <el-table-column label="累计收益" min-width="120" align="right">
          <template #default="{ row }">
            <span class="num" :class="toneClass(row.totalReturnPct)">{{ fmtMoney(row.totalReturn) }}（{{ fmtPct(row.totalReturnPct) }}）</span>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && summary?.positions.length"
        :items="summary.positions"
        row-key="fundCode"
        :primary="(r) => r.fundName"
        :secondary="(r) => `${r.fundCode} · ${FUND_TYPE_LABEL[r.fundType]}`"
        clickable
        :fields="[
          { label: '份额', value: (r) => fmtMoney(r.shares) },
          { label: '成本', value: (r) => '¥' + fmtMoney(r.costBasis) },
          { label: '最新净值', value: (r) => (r.navStatus === 'confirmed' ? (r.latestNav ?? '--') : `${r.latestNav ?? '--'}（待公布）`) },
          { label: '当日涨跌', value: (r) => fmtPct(r.dailyReturnPct), tone: (r) => toneClass(r.dailyReturnPct) },
          { label: '当日盈亏', value: (r) => fmtMoney(r.dayProfit), tone: (r) => toneClass(r.dayProfit) },
          { label: '市值', value: (r) => '¥' + fmtMoney(r.marketValue) },
          {
            label: '累计收益',
            value: (r) => `${fmtMoney(r.totalReturn)}（${fmtPct(r.totalReturnPct)}）`,
            tone: (r) => toneClass(r.totalReturnPct),
            full: true,
          },
        ]"
        @row-click="openRow"
      />
      <el-empty v-else-if="!loading" description="暂无持仓，录入第一笔申购流水开始监测" />
    </section>

    <div class="two-col">
      <!-- 行业集中度 -->
      <section class="panel" v-loading="loading">
        <h3 class="panel-title">行业集中度</h3>
        <p class="panel-note" v-if="concentration">{{ concentration.coverageNote }}<template v-if="concentration.asOfReportDate">，报告期 {{ fmtDate(concentration.asOfReportDate) }}</template></p>
        <div class="industry-list">
          <div v-for="i in totalIndustry" :key="i.name" class="industry-row">
            <span class="industry-name">{{ i.name }}</span>
            <div class="industry-bar">
              <div class="industry-fill" :style="{ width: (Number(i.weight) / maxIndustryWeight * 100) + '%' }"></div>
            </div>
            <span class="num industry-weight">{{ fmtPct(i.weight, 2, false) }}</span>
          </div>
        </div>
        <p class="panel-note" v-if="concentration?.topIndustryPct">
          单一行业最高占比 {{ fmtPct(concentration.topIndustryPct, 2, false) }}，占比越高，行业波动对组合的影响越大。
        </p>
      </section>

      <!-- 重仓个股穿透 -->
      <section class="panel" v-loading="loading">
        <h3 class="panel-title">重仓个股穿透</h3>
        <el-table v-if="!isMobile && concentration?.topStocks.length" :data="concentration.topStocks" size="small">
          <el-table-column label="股票" min-width="110">
            <template #default="{ row }">
              <span>{{ row.stockName }}</span>
              <span class="num sub stock-code">{{ row.stockCode }}</span>
            </template>
          </el-table-column>
          <el-table-column label="行业" min-width="80">
            <template #default="{ row }"><span class="dim">{{ row.industry ?? '其他' }}</span></template>
          </el-table-column>
          <el-table-column label="穿透占比" width="90" align="right">
            <template #default="{ row }"><span class="num">{{ fmtPct(row.weight, 2, false) }}</span></template>
          </el-table-column>
          <el-table-column label="来自基金" min-width="130">
            <template #default="{ row }"><span class="dim small">{{ row.funds.join('、') }}</span></template>
          </el-table-column>
        </el-table>
        <DataCards
          v-else-if="isMobile && concentration?.topStocks.length"
          :items="concentration.topStocks"
          row-key="stockCode"
          :primary="(r) => r.stockName"
          :secondary="(r) => r.stockCode"
          :fields="[
            { label: '行业', value: (r) => r.industry ?? '其他' },
            { label: '穿透占比', value: (r) => fmtPct(r.weight, 2, false) },
            { label: '来自基金', value: (r) => r.funds.join('、'), full: true },
          ]"
        />
        <p v-else-if="!loading" class="panel-note">暂无穿透数据。</p>
      </section>
    </div>

    <!-- 基金相关度 -->
    <section v-if="corr.matrix.length" class="panel corr-panel">
      <h3 class="panel-title">基金相关度</h3>
      <p class="panel-note">近 250 个交易日日收益的相关系数。越接近 1 越同涨同跌，分散效果越弱。</p>
      <div class="corr-wrap">
        <div class="corr-scroll">
          <table class="corr">
            <thead>
              <tr>
                <th></th>
                <th v-for="n in corr.names" :key="n">{{ corrLabel(n) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in corr.matrix" :key="i">
                <th>{{ corrLabel(corr.names[i] ?? '') }}</th>
                <td
                  v-for="(v, j) in row"
                  :key="j"
                  :class="{ diag: i === j }"
                  :style="i === j ? {} : corrStyle(v)"
                >
                  {{ v === null ? '--' : Number(v).toFixed(2) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul class="corr-notes">
          <li v-for="p in corrPairs" :key="p.label">
            <span>{{ p.label }}</span>
            <b class="num" :class="p.value >= 0.7 ? 'tone-up' : 'tone-flat'">{{ p.value.toFixed(2) }}</b>
          </li>
          <li v-if="!corrPairs.length" class="empty-note">样本不足，暂无法计算。</li>
        </ul>
      </div>
    </section>

    <!-- 交易流水 -->
    <section class="panel">
      <div class="tx-head">
        <h3 class="panel-title">交易流水</h3>
        <el-select v-model="txQuery.fundCode" class="tx-select" placeholder="全部基金" clearable size="small" placement="bottom-start" :teleported="false" @change="() => { txQuery.page = 1; loadTxs(); }">
          <el-option v-for="f in funds" :key="f.code" :label="`${f.name}（${f.code}）`" :value="f.code" />
        </el-select>
      </div>
      <el-table v-if="!isMobile" v-loading="txLoading" :data="txs">
        <el-table-column label="日期" width="110">
          <template #default="{ row }"><span class="num">{{ fmtDate(row.tradeDate) }}</span></template>
        </el-table-column>
        <el-table-column label="基金" min-width="170">
          <template #default="{ row }">{{ row.fundName }} <span class="num sub">（{{ row.fundCode }}）</span></template>
        </el-table-column>
        <el-table-column label="类型" width="100">
          <template #default="{ row }">
            <el-tag :type="row.type === 'buy' ? 'warning' : row.type === 'sell' ? 'danger' : 'info'" effect="dark" size="small" disable-transitions>
              {{ TX_TYPE_LABEL[row.type] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="份额" width="110" align="right">
          <template #default="{ row }"><span class="num">{{ fmtMoney(row.shares) }}</span></template>
        </el-table-column>
        <el-table-column label="金额" width="110" align="right">
          <template #default="{ row }"><span class="num">¥{{ fmtMoney(row.amount) }}</span></template>
        </el-table-column>
        <el-table-column label="手续费" width="90" align="right">
          <template #default="{ row }"><span class="num dim">¥{{ fmtMoney(row.fee) }}</span></template>
        </el-table-column>
        <el-table-column label="账户" width="100">
          <template #default="{ row }"><span class="acc-tag">{{ row.accountId }}</span></template>
        </el-table-column>
        <el-table-column label="备注" min-width="100">
          <template #default="{ row }"><span class="dim">{{ row.note || '--' }}</span></template>
        </el-table-column>
        <el-table-column label="" width="120" align="right">
          <template #default="{ row }">
            <el-button text size="small" @click.stop="openEdit(row as TransactionDTO)">修正</el-button>
            <el-button text size="small" type="danger" @click.stop="removeTx(row as TransactionDTO)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="txs.length"
        :items="txs"
        row-key="id"
        :primary="(r) => r.fundName"
        :secondary="(r) => `${r.fundCode} · ${r.accountId}`"
        :fields="[
          { label: '日期', value: (r) => fmtDate(r.tradeDate) },
          { label: '份额', value: (r) => fmtMoney(r.shares) },
          { label: '金额', value: (r) => '¥' + fmtMoney(r.amount) },
          { label: '手续费', value: (r) => '¥' + fmtMoney(r.fee) },
          { label: '备注', value: (r) => r.note || '--', full: true },
        ]"
      >
        <template #badge="{ row }">
          <el-tag :type="row.type === 'buy' ? 'warning' : row.type === 'sell' ? 'danger' : 'info'" effect="dark" size="small" disable-transitions>
            {{ TX_TYPE_LABEL[row.type] }}
          </el-tag>
        </template>
        <template #actions="{ row }">
          <el-button text size="small" @click.stop="openEdit(row as TransactionDTO)">修正</el-button>
          <el-button text size="small" type="danger" @click.stop="removeTx(row as TransactionDTO)">删除</el-button>
        </template>
      </DataCards>
      <p v-else-if="!txLoading" class="panel-note">暂无符合筛选条件的流水。</p>
      <div class="pager">
        <el-pagination
          v-model:current-page="txQuery.page"
          layout="prev, pager, next, total"
          :total="txTotal"
          :page-size="txQuery.pageSize"
          background
          @current-change="loadTxs"
        />
      </div>
    </section>

    <!-- 添加基金 -->
    <el-dialog v-model="addVisible" title="添加基金" width="440px">
      <el-form label-width="84px" label-position="left" @submit.prevent>
        <el-form-item label="基金代码" required>
          <el-input
            v-model="addCode"
            maxlength="6"
            placeholder="6 位代码，如 110022"
            inputmode="numeric"
            clearable
          />
        </el-form-item>
      </el-form>
      <div v-if="addCodeValid" class="add-profile">
        <el-skeleton v-if="lookingUp" :rows="2" animated style="padding: 4px 0" />
        <template v-else-if="addProfile">
          <p class="add-name">{{ addProfile.name }}</p>
          <p class="add-meta num">{{ addProfile.code }} · {{ FUND_TYPE_LABEL[addProfile.type] }}<template v-if="addProfile.typeText">（{{ addProfile.typeText }}）</template></p>
          <p v-if="addProfile.manager || addProfile.company" class="add-meta">
            {{ [addProfile.manager, addProfile.company].filter(Boolean).join(' · ') }}
          </p>
          <p v-if="addProfile.exists" class="add-exists">该基金已在监测列表中，无需重复添加</p>
        </template>
      </div>
      <p v-else class="add-hint">输满 6 位代码后自动查询基金档案，确认后回填历史净值与重仓股。</p>
      <template #footer>
        <el-button @click="addVisible = false">取消</el-button>
        <el-button type="primary" :loading="adding" :disabled="!addProfile || addProfile.exists" @click="submitAddFund">
          添加并回填净值
        </el-button>
      </template>
    </el-dialog>

    <!-- 录入流水 -->
    <el-dialog v-model="dialogVisible" :title="`${editingId ? '修正' : '录入'}${typeLabel}流水`" width="440px">
      <el-form label-width="84px" label-position="left">
        <el-form-item label="基金" required>
          <el-select v-model="form.fundCode" filterable placement="bottom-start" :teleported="false" placeholder="选择或搜索基金代码" style="width: 100%">
            <el-option v-for="f in funds" :key="f.code" :label="`${f.name}（${f.code}）`" :value="f.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="类型" required>
          <el-radio-group v-model="form.type">
            <el-radio-button value="buy">申购</el-radio-button>
            <el-radio-button value="sell">赎回</el-radio-button>
            <el-radio-button value="cash_dividend">现金分红</el-radio-button>
            <el-radio-button value="reinvest_dividend">红利再投</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.type !== 'cash_dividend'" :label="form.type === 'reinvest_dividend' ? '新增份额' : '份额'" required>
          <el-input-number v-model="form.shares" :min="0.01" :precision="2" :controls="false" placeholder="如 1000.00" style="width: 100%" />
        </el-form-item>
        <el-form-item v-if="form.type !== 'reinvest_dividend'" label="金额" required>
          <el-input-number v-model="form.amount" :min="0" :precision="2" :controls="false" placeholder="发生金额" style="width: 100%" />
        </el-form-item>
        <el-form-item label="手续费">
          <el-input-number v-model="form.fee" :min="0" :precision="2" :controls="false" style="width: 100%" />
        </el-form-item>
        <el-form-item label="交易日期" required>
          <div class="trade-date-box">
            <el-date-picker v-model="form.tradeDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" />
            <el-checkbox v-if="!editingId" v-model="form.afterCutoff">15:00 后提交</el-checkbox>
            <p v-if="form.tradeDate" class="trade-date-hint">
              <template v-if="editingId">按填写的日期直接保存（修正不再顺延净值确认日）</template>
              <template v-else>{{ form.afterCutoff ? `将按下一交易日 ${confirmDate} 的净值确认` : `按 ${confirmDate} 当日净值确认` }}</template>
            </p>
          </div>
        </el-form-item>
        <el-form-item label="账户">
          <el-select
            v-model="form.accountId"
            filterable
            allow-create
            default-first-option
            placement="bottom-start"
            :teleported="false"
            placeholder="默认 default"
            style="width: 100%"
          >
            <el-option v-for="a in accounts" :key="a.accountId" :label="a.accountId" :value="a.accountId" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" maxlength="128" placeholder="选填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitTx">{{ editingId ? '保存修正' : '保存流水' }}</el-button>
      </template>
    </el-dialog>

    <!-- CSV 导入 -->
    <el-dialog v-model="importVisible" title="导入流水 CSV" width="560px">
      <p class="import-hint">
        列顺序：交易日期, 基金代码, 基金名称, 类型, 份额, 金额, 手续费, 账户, 备注。<br />
        类型可写「申购 / 赎回 / 现金分红 / 红利再投」；首行表头会自动跳过。
      </p>
      <input class="file-input" type="file" accept=".csv,text/csv" @change="onCsvFile" />
      <el-input
        v-model="importText"
        type="textarea"
        :rows="9"
        placeholder="也可以直接粘贴 CSV 内容…"
      />
      <div v-if="importResult" class="import-result">
        <p>
          成功 <b class="tone-down">{{ importResult.inserted }}</b> 条，失败
          <b class="tone-up">{{ importResult.failed.length }}</b> 条
        </p>
        <ul v-if="importResult.failed.length" class="fail-list">
          <li v-for="f in importResult.failed.slice(0, 8)" :key="f.index">{{ f.message }}</li>
        </ul>
      </div>
      <template #footer>
        <el-button @click="importVisible = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">开始导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
  margin-bottom: 18px;
}
.stat { display: flex; flex-direction: column; gap: 3px; }
.stat-label { font-size: 12px; color: var(--ink-dim); }
.stat-value { font-size: 28px; font-weight: 700; line-height: 1.25; }
.stat-sub { font-size: 12px; color: var(--ink-faint); }

/* 账户口径条 */
.account-bar { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin-bottom: 18px; flex-wrap: wrap; }
.acc-left { display: flex; flex-direction: column; gap: 2px; }
.acc-left .panel-title { margin: 0; }
.head-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.acc-select { width: 180px; }
.tx-select { width: 200px; }
.acc-tag { font-size: 11px; color: var(--ink-dim); background: var(--panel-2); padding: 2px 8px; border-radius: 999px; }

/* CSV 导入 */
.import-hint { margin: 0 0 12px; font-size: 12px; color: var(--ink-dim); line-height: 1.7; }
.file-input { display: block; margin-bottom: 12px; font-size: 12px; color: var(--ink-dim); }
.import-result { margin-top: 12px; font-size: 13px; }
.import-result p { margin: 0; }
.fail-list { margin: 8px 0 0; padding-left: 18px; color: var(--ink-dim); font-size: 12px; line-height: 1.7; }

/* 交易日期与 15:00 截止 */
.trade-date-box { display: flex; flex-direction: column; gap: 2px; width: 100%; }
.trade-date-hint { margin: 0; font-size: 12px; color: var(--ink-dim); line-height: 1.5; }

/* 添加基金 */
.head-btns { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.add-hint { margin: 0; font-size: 12px; color: var(--ink-dim); line-height: 1.7; }
.add-profile {
  background: var(--panel-2);
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.add-name { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; }
.add-meta { margin: 0; font-size: 12px; color: var(--ink-dim); }
.add-exists { margin: 4px 0 0; font-size: 12px; color: var(--warn, #b26a00); }

.fund-link { color: var(--ink); text-decoration: none; display: flex; flex-direction: column; }
.fund-link:hover b { color: var(--accent); }
.fund-code { font-size: 11px; color: var(--ink-faint); }
.dim { color: var(--ink-dim); }
.sub { font-size: 11px; }
.small { font-size: 12px; }
.stock-code { color: var(--ink-faint); margin-left: 6px; }

.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin: 14px 0;
}

.industry-list { display: flex; flex-direction: column; gap: 8px; margin: 14px 0; }
.industry-row { display: grid; grid-template-columns: 72px 1fr 56px; align-items: center; gap: 10px; }
.industry-name { font-size: 13px; color: var(--ink-dim); }
.industry-bar { height: 10px; background: var(--panel-2); border-radius: 5px; overflow: hidden; }
.industry-fill { height: 100%; background: var(--accent); border-radius: 5px; transition: width 0.5s ease; }
.industry-weight { font-size: 12px; text-align: right; color: var(--ink); }

.tx-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.tx-head .panel-title { margin: 0; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }

/* 相关度矩阵 */
.corr-panel { margin-bottom: 14px; }
.corr-wrap { display: grid; grid-template-columns: minmax(0, 1fr) 240px; gap: 24px; align-items: start; margin-top: 16px; }
.corr-scroll { overflow-x: auto; }
.corr { border-collapse: separate; border-spacing: 3px; font-size: 12px; }
.corr th { font-weight: 500; color: var(--ink-dim); font-size: 11px; padding: 2px 5px; white-space: nowrap; }
.corr thead th { text-align: left; }
.corr tbody th { text-align: right; color: var(--ink-dim); }
.corr td {
  width: 44px; height: 32px; text-align: center; border-radius: 6px;
  font-family: var(--font-num); color: var(--ink); background: var(--panel-2);
}
.corr td.diag { color: var(--ink-faint); }
.corr-notes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 9px; }
.corr-notes li { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; color: var(--ink-dim); padding-bottom: 9px; border-bottom: 1px solid var(--line); }
.corr-notes li:last-child { border-bottom: none; }
.corr-notes b { font-weight: 600; }
.corr-notes li.empty-note { border-bottom: none; }

@media (max-width: 900px) {
  .two-col { grid-template-columns: 1fr; }
  .stats { grid-template-columns: repeat(2, 1fr); }
  .corr-wrap { grid-template-columns: 1fr; gap: 18px; }
  .account-bar { gap: 12px; }
  .head-actions { width: 100%; }
}

@media (max-width: 768px) {
  .stats { gap: 10px; margin-bottom: 14px; }
  .stat { padding: 13px 12px; }
  .stat-value { font-size: 20px; }
  .acc-select { width: 100%; flex: 1 1 100%; }
  .head-actions .el-button { flex: 1 1 auto; }
  .tx-head { flex-wrap: wrap; gap: 8px; }
  .tx-select { width: 100%; }
  .industry-row { grid-template-columns: 60px 1fr 50px; gap: 8px; }
  .industry-name { font-size: 12px; }
  .pager { justify-content: center; }
  .corr td { width: 40px; height: 30px; }
  .corr { border-spacing: 2px; }
  .two-col { gap: 12px; margin: 12px 0; }
}
</style>
