<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus/es/components/message/index';
import { ElMessageBox } from 'element-plus/es/components/message-box/index';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { api } from '@/api';
import type { DcaOrderDTO, DcaPlanDTO, FundDTO } from '@/api/types';
import { fmtMoney, fmtDate } from '@/utils/format';
import { nextTradingDate } from '@/utils/tradingTime';
import DataCards from '@/components/DataCards.vue';
import { useIsMobile } from '@/composables/useIsMobile';

const loading = ref(true);
const isMobile = useIsMobile();
const plans = ref<DcaPlanDTO[]>([]);
const orders = ref<DcaOrderDTO[]>([]);
const funds = ref<FundDTO[]>([]);
const generating = ref(false);

const WEEK_LABEL: Record<number, string> = { 1: '周一', 2: '周二', 3: '周三', 4: '周四', 5: '周五', 6: '周六', 7: '周日' };

const todayIso = () => {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
};

const pendingOrders = computed(() => orders.value.filter((o) => o.status === 'pending'));
const historyOrders = computed(() => orders.value.filter((o) => o.status !== 'pending'));

const monthlyEstimate = computed(() =>
  plans.value
    .filter((p) => p.enabled)
    .reduce((sum, p) => sum + (p.frequency === 'weekly' ? (Number(p.amount) * 52) / 12 : Number(p.amount)), 0)
);

const nextDue = computed(() => {
  const dates = plans.value.filter((p) => p.enabled && p.nextDueDate).map((p) => p.nextDueDate!);
  if (!dates.length) return null;
  return dates.sort()[0]!;
});

const pendingTotal = computed(() => pendingOrders.value.reduce((s, o) => s + Number(o.amount), 0));

function frequencyText(plan: DcaPlanDTO): string {
  if (plan.frequency === 'weekly') return `每周${WEEK_LABEL[plan.dayOfWeek ?? 1] ?? ''}`;
  return `每月 ${plan.dayOfMonth ?? 1} 日`;
}

const STATUS_LABEL: Record<DcaOrderDTO['status'], string> = { pending: '待确认', confirmed: '已确认', skipped: '已跳过' };

async function load() {
  loading.value = true;
  try {
    const [p, o, f] = await Promise.all([
      api.dcaPlans(),
      api.dcaOrders({ status: 'all', limit: 100 }),
      api.funds(),
    ]);
    plans.value = p;
    orders.value = o;
    funds.value = f;
  } finally {
    loading.value = false;
  }
}

/* ---------- 新建计划 ---------- */
const createVisible = ref(false);
const submitting = ref(false);
const form = reactive({
  fundCode: '',
  amount: 500,
  frequency: 'monthly' as 'weekly' | 'monthly',
  dayOfWeek: 1,
  dayOfMonth: 5,
  startDate: todayIso(),
  endDate: '',
  accountId: 'default',
  note: '',
});

function openCreate() {
  form.fundCode = '';
  form.amount = 500;
  form.frequency = 'monthly';
  form.dayOfWeek = 1;
  form.dayOfMonth = 5;
  form.startDate = todayIso();
  form.endDate = '';
  form.accountId = 'default';
  form.note = '';
  createVisible.value = true;
}

async function submitCreate() {
  if (!form.fundCode) return ElMessage.warning('请选择基金');
  if (!form.amount || form.amount <= 0) return ElMessage.warning('每期金额须大于 0');
  if (!form.startDate) return ElMessage.warning('请选择开始日期');
  if (form.endDate && form.endDate < form.startDate) return ElMessage.warning('结束日期不能早于开始日期');
  submitting.value = true;
  try {
    await api.createDcaPlan({
      fundCode: form.fundCode,
      amount: form.amount,
      frequency: form.frequency,
      dayOfWeek: form.frequency === 'weekly' ? form.dayOfWeek : undefined,
      dayOfMonth: form.frequency === 'monthly' ? form.dayOfMonth : undefined,
      accountId: form.accountId.trim() || 'default',
      startDate: form.startDate,
      endDate: form.endDate || undefined,
      note: form.note || undefined,
    });
    ElMessage.success('定投计划已保存，到点后可一键生成待确认期次');
    createVisible.value = false;
    await load();
  } finally {
    submitting.value = false;
  }
}

async function togglePlan(row: DcaPlanDTO) {
  await api.setDcaPlanEnabled(row.id, !row.enabled);
  ElMessage.success(row.enabled ? '计划已暂停' : '计划已恢复');
  await load();
}

async function removePlan(row: DcaPlanDTO) {
  try {
    await ElMessageBox.confirm(
      `删除「${row.fundName} · ${frequencyText(row)}」的定投计划？已生成的期次记录一并移除，已确认的流水不受影响。`,
      '删除定投计划',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    );
    await api.removeDcaPlan(row.id);
    ElMessage.success('定投计划已删除');
    await load();
  } catch {
    /* 取消 */
  }
}

/* ---------- 生成到期待确认 ---------- */
async function generateDue() {
  generating.value = true;
  try {
    const res = await api.generateDca();
    if (res.generated > 0) ElMessage.success(`已生成 ${res.generated} 期待确认记录，请核对份额后确认`);
    else ElMessage.info('暂无到期的期次。到了应扣日再来看看。');
    await load();
  } finally {
    generating.value = false;
  }
}

/* ---------- 确认期次 ---------- */
const confirmVisible = ref(false);
const confirming = ref(false);
const current = ref<DcaOrderDTO | null>(null);
const confirmForm = reactive({ shares: undefined as number | undefined, fee: 0, tradeDate: '', afterCutoff: false });
const latestNav = ref<number | null>(null);

/** 净值确认日：15:00 后提交顺延到下一交易日，其余按交易日期当天 */
const confirmDate = computed(() =>
  confirmForm.tradeDate ? (confirmForm.afterCutoff ? nextTradingDate(confirmForm.tradeDate) : confirmForm.tradeDate) : ''
);

async function openConfirm(order: DcaOrderDTO) {
  current.value = order;
  confirmForm.shares = undefined;
  confirmForm.fee = 0;
  confirmForm.tradeDate = order.dueDate;
  confirmForm.afterCutoff = false;
  latestNav.value = null;
  confirmVisible.value = true;
  try {
    const nav = await api.nav(order.fundCode);
    const items = nav.items ?? [];
    if (items.length) {
      const latest = items.reduce((a, b) => (a.navDate >= b.navDate ? a : b), items[0]!);
      const navValue = Number(latest.unitNav);
      if (navValue > 0) {
        latestNav.value = navValue;
        confirmForm.shares = Number((Number(order.amount) / navValue).toFixed(2));
      }
    }
  } catch {
    /* 净值取不到就让用户手填 */
  }
}

async function submitConfirm() {
  if (!current.value) return;
  if (!confirmForm.shares || confirmForm.shares <= 0) return ElMessage.warning('请填写确认份额（须大于 0）');
  if (confirmForm.fee < 0) return ElMessage.warning('手续费不能为负');
  if (!confirmForm.tradeDate) return ElMessage.warning('请选择交易日期');
  confirming.value = true;
  try {
    await api.confirmDcaOrder(current.value.id, {
      shares: confirmForm.shares,
      fee: confirmForm.fee || 0,
      tradeDate: confirmForm.tradeDate,
      afterCutoff: confirmForm.afterCutoff || undefined,
    });
    ElMessage.success('已写入申购流水，可在「持仓与流水」查看');
    confirmVisible.value = false;
    await load();
  } finally {
    confirming.value = false;
  }
}

async function skipOrder(order: DcaOrderDTO) {
  try {
    await ElMessageBox.confirm(`跳过 ${order.periodKey} 这一期（${fmtMoney(order.amount)}）？跳过不会产生流水。`, '跳过本期', {
      confirmButtonText: '跳过',
      cancelButtonText: '先留着',
      type: 'warning',
    });
    await api.skipDcaOrder(order.id);
    ElMessage.success('已跳过该期');
    await load();
  } catch {
    /* 取消 */
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2 class="page-title">定投计划</h2>
        <p class="page-sub">到点生成「待确认期次」，份额由你核对后才入账 —— 系统不代你下单，也不构成投资建议</p>
      </div>
      <div class="head-actions">
        <el-button :icon="Refresh" :loading="generating" @click="generateDue">生成到期待确认</el-button>
        <el-button type="primary" :icon="Plus" @click="openCreate">新建计划</el-button>
      </div>
    </div>

    <section class="strip" v-loading="loading">
      <div class="stat">
        <span class="stat-label">启用中的计划</span>
        <span class="stat-value num">{{ plans.filter((p) => p.enabled).length }}</span>
        <span class="stat-sub">共 {{ plans.length }} 条规则</span>
      </div>
      <div class="stat">
        <span class="stat-label">待确认期次</span>
        <span class="stat-value num" :class="{ 'has-pending': pendingOrders.length > 0 }">{{ pendingOrders.length }}</span>
        <span class="stat-sub">合计 {{ fmtMoney(pendingTotal) }} 元</span>
      </div>
      <div class="stat">
        <span class="stat-label">最近一次应扣日</span>
        <span class="stat-value num">{{ nextDue ? fmtDate(nextDue) : '--' }}</span>
        <span class="stat-sub">按当前排期推算</span>
      </div>
      <div class="stat">
        <span class="stat-label">每月计划投入</span>
        <span class="stat-value num">{{ fmtMoney(monthlyEstimate) }}</span>
        <span class="stat-sub">按周投折算为月均</span>
      </div>
    </section>

    <section class="panel" v-loading="loading">
      <h3 class="panel-title">待确认期次</h3>
      <el-table v-if="!isMobile && pendingOrders.length" :data="pendingOrders">
        <el-table-column label="基金" min-width="190">
          <template #default="{ row }">
            <b>{{ row.fundName }}</b>
            <span class="num dim">（{{ row.fundCode }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="期次" width="110">
          <template #default="{ row }"><span class="num">{{ row.periodKey }}</span></template>
        </el-table-column>
        <el-table-column label="应扣日" width="120">
          <template #default="{ row }"><span class="num">{{ fmtDate(row.dueDate) }}</span></template>
        </el-table-column>
        <el-table-column label="计划金额" width="120" align="right">
          <template #default="{ row }"><span class="num">{{ fmtMoney(row.amount) }}</span></template>
        </el-table-column>
        <el-table-column label="账户" width="110">
          <template #default="{ row }"><span class="dim">{{ row.accountId }}</span></template>
        </el-table-column>
        <el-table-column label="" width="170" align="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" @click="openConfirm(row as DcaOrderDTO)">确认份额</el-button>
            <el-button size="small" text @click="skipOrder(row as DcaOrderDTO)">跳过</el-button>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && pendingOrders.length"
        :items="pendingOrders"
        row-key="id"
        :primary="(r) => r.fundName"
        :secondary="(r) => `${r.fundCode} · ${r.periodKey}`"
        :fields="[
          { label: '应扣日', value: (r) => fmtDate(r.dueDate) },
          { label: '计划金额', value: (r) => fmtMoney(r.amount) },
          { label: '账户', value: (r) => r.accountId, full: true },
        ]"
      >
        <template #actions="{ row }">
          <el-button size="small" type="primary" @click="openConfirm(row)">确认份额</el-button>
          <el-button size="small" text @click="skipOrder(row)">跳过</el-button>
        </template>
      </DataCards>
      <p v-else-if="!loading" class="panel-note">
        没有到期的待确认期次。到了应扣日点右上角「生成到期待确认」，系统只生成记录，不会自动扣款。
      </p>
    </section>

    <section class="panel" v-loading="loading">
      <h3 class="panel-title">我的定投规则</h3>
      <el-table v-if="!isMobile && plans.length" :data="plans">
        <el-table-column label="基金" min-width="190">
          <template #default="{ row }">
            <b>{{ row.fundName }}</b>
            <span class="num dim">（{{ row.fundCode }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="频率" width="120">
          <template #default="{ row }">{{ frequencyText(row as DcaPlanDTO) }}</template>
        </el-table-column>
        <el-table-column label="每期金额" width="120" align="right">
          <template #default="{ row }"><span class="num">{{ fmtMoney(row.amount) }}</span></template>
        </el-table-column>
        <el-table-column label="下次应扣日" width="130">
          <template #default="{ row }">
            <span class="num">{{ row.enabled ? fmtDate(row.nextDueDate) : '已暂停' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="待确认" width="100">
          <template #default="{ row }">
            <span class="num" :class="{ 'has-pending': row.pendingCount > 0 }">{{ row.pendingCount }} 期</span>
          </template>
        </el-table-column>
        <el-table-column label="开始 / 结束" min-width="180">
          <template #default="{ row }">
            <span class="num dim">{{ fmtDate(row.startDate) }} 起{{ row.endDate ? `，至 ${fmtDate(row.endDate)}` : '' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-switch :model-value="row.enabled" @change="() => togglePlan(row as DcaPlanDTO)" />
          </template>
        </el-table-column>
        <el-table-column label="" width="80" align="right">
          <template #default="{ row }">
            <el-button text size="small" type="danger" @click="removePlan(row as DcaPlanDTO)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && plans.length"
        :items="plans"
        row-key="id"
        :primary="(r) => r.fundName"
        :secondary="(r) => r.fundCode"
        :fields="[
          { label: '频率', value: (r) => frequencyText(r) },
          { label: '每期金额', value: (r) => fmtMoney(r.amount) },
          { label: '下次应扣日', value: (r) => (r.enabled ? fmtDate(r.nextDueDate) : '已暂停') },
          { label: '待确认', value: (r) => `${r.pendingCount} 期` },
          {
            label: '起止',
            value: (r) => `${fmtDate(r.startDate)} 起${r.endDate ? `，至 ${fmtDate(r.endDate)}` : ''}`,
            full: true,
          },
        ]"
      >
        <template #badge="{ row }">
          <el-switch :model-value="row.enabled" @change="() => togglePlan(row as DcaPlanDTO)" />
        </template>
        <template #actions="{ row }">
          <el-button text size="small" type="danger" @click="removePlan(row as DcaPlanDTO)">删除</el-button>
        </template>
      </DataCards>
      <el-empty v-else-if="!loading" description="还没有定投计划">
        <el-button type="primary" @click="openCreate">新建计划</el-button>
      </el-empty>
    </section>

    <section class="panel" v-loading="loading">
      <h3 class="panel-title">期次记录</h3>
      <el-table v-if="!isMobile && historyOrders.length" :data="historyOrders" size="small">
        <el-table-column label="应扣日" width="120">
          <template #default="{ row }"><span class="num">{{ fmtDate(row.dueDate) }}</span></template>
        </el-table-column>
        <el-table-column label="基金" min-width="180">
          <template #default="{ row }">{{ row.fundName }}<span class="num dim">（{{ row.fundCode }}）</span></template>
        </el-table-column>
        <el-table-column label="期次" width="110">
          <template #default="{ row }"><span class="num">{{ row.periodKey }}</span></template>
        </el-table-column>
        <el-table-column label="金额" width="110" align="right">
          <template #default="{ row }"><span class="num">{{ fmtMoney(row.amount) }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 'confirmed' ? 'success' : 'info'" size="small" effect="plain" disable-transitions>
              {{ STATUS_LABEL[row.status as DcaOrderDTO['status']] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="流水 / 处理时间" min-width="190">
          <template #default="{ row }">
            <span v-if="row.transactionId" class="num dim">流水 #{{ row.transactionId }} · {{ fmtDate(row.confirmedAt) }}</span>
            <span v-else class="dim">未产生流水</span>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && historyOrders.length"
        :items="historyOrders"
        row-key="id"
        :primary="(r) => r.fundName"
        :secondary="(r) => `${r.fundCode} · ${r.periodKey}`"
        :fields="[
          { label: '应扣日', value: (r) => fmtDate(r.dueDate) },
          { label: '金额', value: (r) => fmtMoney(r.amount) },
          {
            label: '流水 / 处理时间',
            value: (r) => (r.transactionId ? `#${r.transactionId} · ${fmtDate(r.confirmedAt)}` : '未产生流水'),
            full: true,
          },
        ]"
      >
        <template #badge="{ row }">
          <el-tag :type="row.status === 'confirmed' ? 'success' : 'info'" size="small" effect="plain" disable-transitions>
            {{ STATUS_LABEL[row.status as DcaOrderDTO['status']] }}
          </el-tag>
        </template>
      </DataCards>
      <p v-else-if="!loading" class="panel-note">确认或跳过后的期次会出现在这里，用来回看每月到底投了没有。</p>
    </section>

    <el-dialog v-model="createVisible" title="新建定投计划" width="480px">
      <el-form label-width="92px" label-position="left">
        <el-form-item label="基金" required>
          <el-select v-model="form.fundCode" filterable placement="bottom-start" :teleported="false" placeholder="选择或搜索基金" style="width: 100%">
            <el-option v-for="f in funds" :key="f.code" :label="`${f.name}（${f.code}）`" :value="f.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="每期金额" required>
          <el-input-number v-model="form.amount" :min="1" :step="100" :controls="false" style="width: 160px" />
          <span class="unit">元</span>
        </el-form-item>
        <el-form-item label="频率" required>
          <el-radio-group v-model="form.frequency">
            <el-radio-button value="monthly">每月</el-radio-button>
            <el-radio-button value="weekly">每周</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.frequency === 'monthly'" label="每月几号" required>
          <el-input-number v-model="form.dayOfMonth" :min="1" :max="28" :controls="false" style="width: 120px" />
          <span class="unit">日（1–28，避开月末）</span>
        </el-form-item>
        <el-form-item v-else label="每周几" required>
          <el-select v-model="form.dayOfWeek" :teleported="false" style="width: 160px">
            <el-option v-for="(label, value) in WEEK_LABEL" :key="value" :label="label" :value="Number(value)" />
          </el-select>
        </el-form-item>
        <el-form-item label="开始日期" required>
          <el-date-picker v-model="form.startDate" type="date" value-format="YYYY-MM-DD" :clearable="false" style="width: 160px" />
        </el-form-item>
        <el-form-item label="结束日期">
          <el-date-picker v-model="form.endDate" type="date" value-format="YYYY-MM-DD" placeholder="不填则长期有效" style="width: 160px" />
        </el-form-item>
        <el-form-item label="记账账户">
          <el-input v-model="form.accountId" maxlength="32" placeholder="default" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" maxlength="64" placeholder="例如：工资日补仓" />
        </el-form-item>
      </el-form>
      <p class="hint">计划只负责提醒和算好每期金额；真正的成交份额仍以基金公司确认结果为准。</p>
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">保存计划</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="confirmVisible" title="确认本期份额" width="460px">
      <div v-if="current" class="confirm-box">
        <div class="confirm-line">
          <span class="dim">{{ current.fundName }}（{{ current.fundCode }}）</span>
          <span class="num">{{ current.periodKey }} · 应扣 {{ fmtDate(current.dueDate) }}</span>
        </div>
        <div class="confirm-line">
          <span class="dim">计划金额</span>
          <span class="num confirm-amount">{{ fmtMoney(current.amount) }} 元</span>
        </div>
        <p class="hint" v-if="latestNav">
          已按最新净值 {{ latestNav.toFixed(4) }} 预估份额，请以基金公司确认结果为准后修改。
        </p>
      </div>
      <el-form label-width="92px" label-position="left" style="margin-top: 12px">
        <el-form-item label="确认份额" required>
          <el-input-number v-model="confirmForm.shares" :min="0.01" :precision="2" :controls="false" style="width: 160px" />
        </el-form-item>
        <el-form-item label="手续费">
          <el-input-number v-model="confirmForm.fee" :min="0" :precision="2" :controls="false" style="width: 160px" />
          <span class="unit">元</span>
        </el-form-item>
        <el-form-item label="交易日期" required>
          <div class="confirm-date-box">
            <el-date-picker v-model="confirmForm.tradeDate" type="date" value-format="YYYY-MM-DD" :clearable="false" style="width: 160px" />
            <el-checkbox v-model="confirmForm.afterCutoff">15:00 后提交</el-checkbox>
            <p class="confirm-date-hint">
              {{ confirmForm.afterCutoff ? `将按下一交易日 ${confirmDate} 的净值确认` : `按 ${confirmDate} 当日净值确认` }}
            </p>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="confirmVisible = false">取消</el-button>
        <el-button type="primary" :loading="confirming" @click="submitConfirm">确认并记账</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.head-actions { display: flex; gap: 10px; }

.confirm-date-box { display: flex; flex-direction: column; gap: 2px; }
.confirm-date-hint { margin: 0; font-size: 12px; color: var(--ink-dim); line-height: 1.5; }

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

.has-pending { color: var(--signal-strong); }

.panel { margin-bottom: 16px; }
.dim { color: var(--ink-dim); }

.unit { margin-left: 8px; font-size: 12px; color: var(--ink-faint); }

.hint { margin: 0 0 4px 92px; font-size: 12px; color: var(--ink-faint); }

.confirm-box {
  background: var(--panel-2);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
}

.confirm-line {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  line-height: 1.9;
}

.confirm-amount { font-size: 18px; font-weight: 650; }

@media (max-width: 1100px) {
  .strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 768px) {
  .strip { gap: 10px; margin-bottom: 12px; }
  .stat { padding: 13px 12px; }
  .stat-value { font-size: 20px; }
  .head-actions { width: 100%; }
  .head-actions .el-button { flex: 1; }
  .panel { margin-bottom: 14px; }
  .hint { margin: 8px 0 0; }
  .confirm-line { flex-direction: column; gap: 2px; }
}
</style>
