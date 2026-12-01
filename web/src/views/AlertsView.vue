<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus/es/components/message/index';
import { ElMessageBox } from 'element-plus/es/components/message-box/index';
import { Plus } from '@element-plus/icons-vue';
import { api } from '@/api';
import type { AlertDTO, AlertEventDTO, FundDTO } from '@/api/types';
import { fmtDate, fmtDateTime, METRIC_LABEL, DIRECTION_LABEL, metricUnit } from '@/utils/format';
import type { AlertMetric } from '@/api/types';
import DataCards from '@/components/DataCards.vue';
import { useIsMobile } from '@/composables/useIsMobile';

const loading = ref(true);
const isMobile = useIsMobile();
const alerts = ref<AlertDTO[]>([]);
const funds = ref<FundDTO[]>([]);
const events = ref<AlertEventDTO[]>([]);

const dialogVisible = ref(false);
const submitting = ref(false);
const form = reactive({
  fundCode: '',
  metric: 'daily_change' as AlertMetric,
  direction: 'above' as 'above' | 'below',
  threshold: 3,
});

/** 每个指标的默认阈值、可选方向与填写提示 */
const METRIC_META: Record<AlertMetric, { default: number; precision: number; directions: ('above' | 'below')[]; hint: string }> = {
  daily_change: { default: 3, precision: 2, directions: ['above', 'below'], hint: '单日涨跌幅绝对值越过该百分比时亮灯（如 3 表示 ±3%）' },
  drawdown: { default: 15, precision: 2, directions: ['above'], hint: '从历史高点回撤超过该百分比时亮灯（如 15 表示 15%）' },
  nav: { default: 2, precision: 4, directions: ['below'], hint: '单位净值低于该水位时亮灯' },
  ma_deviation: { default: 5, precision: 2, directions: ['above', 'below'], hint: '净值相对 60 日均线的偏离幅度越过该百分比时亮灯（低于均线为负值，选「跌破阈值」用负数不适用，建议选高于）' },
  volatility20: { default: 25, precision: 2, directions: ['above'], hint: '近 20 个交易日的年化波动率超过该百分比时亮灯，用于识别波动放大' },
  streak_down: { default: 3, precision: 0, directions: ['above'], hint: '连续下跌天数达到该值时亮灯（如 3 表示连跌 3 天）' },
  streak_up: { default: 3, precision: 0, directions: ['above'], hint: '连续上涨天数达到该值时亮灯（如 3 表示连涨 3 天）' },
  new_high: { default: 1, precision: 2, directions: ['below'], hint: '净值距历史最高点的距离不超过该百分比时亮灯（如 1 表示距新高 1% 以内，0 表示创新高当天）' },
  period_return: { default: 10, precision: 2, directions: ['above', 'below'], hint: '近 20 个交易日累计涨跌幅越过该百分比时亮灯（高于 10 表示区间涨超 10%，低于 -10 请填 10 并选「跌破」）' },
  ma_cross: { default: 0, precision: 2, directions: ['above', 'below'], hint: '5 日均线与 20 日均线的位置关系：选「高于」在金叉状态亮灯，选「低于」在死叉状态亮灯，阈值填 0' },
};

/** 指标分组：下拉里按盯守视角归堆 */
const metricOptions: { group: string; options: { value: AlertMetric; label: string }[] }[] = [
  { group: '行情波动', options: [
    { value: 'daily_change', label: '单日涨跌幅' },
    { value: 'volatility20', label: '近20日波动率' },
    { value: 'drawdown', label: '回撤幅度' },
    { value: 'new_high', label: '距历史新高' },
  ] },
  { group: '趋势位置', options: [
    { value: 'ma_deviation', label: '偏离60日均线' },
    { value: 'ma_cross', label: 'MA5/MA20交叉' },
    { value: 'period_return', label: '近20日累计涨跌' },
  ] },
  { group: '价格与节奏', options: [
    { value: 'nav', label: '单位净值' },
    { value: 'streak_down', label: '连续下跌天数' },
    { value: 'streak_up', label: '连续上涨天数' },
  ] },
];

const metricMeta = computed(() => METRIC_META[form.metric]);

const thresholdHint = computed(() => metricMeta.value.hint);

const directionOptions = computed(() =>
  metricMeta.value.directions.map((d) =>
    d === 'above'
      ? { label: '越过阈值（高于）', value: 'above' }
      : { label: '跌破阈值（低于）', value: 'below' }
  )
);

function onMetricChange() {
  form.direction = metricMeta.value.directions[0]!;
  form.threshold = metricMeta.value.default;
}

async function load() {
  loading.value = true;
  try {
    const [a, f, e] = await Promise.all([api.alerts(), api.funds(), api.alertEvents(30)]);
    alerts.value = a;
    funds.value = f;
    events.value = e;
  } finally {
    loading.value = false;
  }
}

function openDialog() {
  form.fundCode = '';
  form.metric = 'daily_change';
  form.direction = 'above';
  form.threshold = 3;
  dialogVisible.value = true;}

async function submit() {
  if (!form.fundCode) return ElMessage.warning('请选择基金');
  if (form.threshold === null || form.threshold < 0) return ElMessage.warning('请输入不小于 0 的阈值');
  submitting.value = true;
  try {
    await api.createAlert({
      fundCode: form.fundCode,
      metric: form.metric,
      direction: form.direction,
      threshold: form.threshold,
    });
    ElMessage.success('提醒规则已创建，系统开始盯守');
    dialogVisible.value = false;
    await load();
  } finally {
    submitting.value = false;
  }
}

async function toggle(row: AlertDTO) {
  await api.setAlertEnabled(row.id, !row.enabled);
  ElMessage.success(row.enabled ? '已暂停盯守' : '已恢复盯守');
  await load();
}

async function remove(row: AlertDTO) {
  try {
    await ElMessageBox.confirm(`删除「${row.fundName} · ${METRIC_LABEL[row.metric]}」的提醒规则？历史触发记录保留。`, '删除提醒', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    });
    await api.removeAlert(row.id);
    ElMessage.success('提醒规则已删除');
    await load();
  } catch {
    /* 取消 */
  }
}

function ruleDesc(row: AlertDTO): string {
  const unit = metricUnit(row.metric);
  if (row.metric === 'ma_cross') {
    return row.direction === 'above' ? '金叉状态（MA5 在 20 日均线上方）' : '死叉状态（MA5 在 20 日均线下方）';
  }
  if (row.metric === 'new_high') {
    return `距历史高点 ≤ ${row.threshold}%`;
  }
  if (row.metric === 'streak_down' || row.metric === 'streak_up') {
    return `连续 ${Number(row.threshold)} 天`;
  }
  const v = row.metric === 'nav' ? Number(row.threshold).toFixed(4) : row.threshold;
  return `${DIRECTION_LABEL[row.direction]} ${v}${unit}`;
}

function metricLabel(row: { metric: AlertMetric }): string {
  return METRIC_LABEL[row.metric];
}

function deliveriesText(row: AlertEventDTO): string {
  return row.deliveries.map((d) => `${d.channel}:${d.status}`).join('，');
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2 class="page-title">提醒设置</h2>
        <p class="page-sub">提醒只告诉你「到线了」，不等于买卖信号，阈值帮你盯，决策你来下</p>
      </div>
      <el-button type="primary" :icon="Plus" @click="openDialog">新建提醒</el-button>
    </div>

    <section class="panel" v-loading="loading">
      <h3 class="panel-title">提醒规则</h3>
      <el-table v-if="!isMobile && alerts.length" :data="alerts">
        <el-table-column label="基金" min-width="180">
          <template #default="{ row }">
            <b>{{ row.fundName }}</b>
            <span class="num dim">（{{ row.fundCode }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="盯什么" min-width="110">
          <template #default="{ row }">{{ metricLabel(row as AlertDTO) }}</template>
        </el-table-column>
        <el-table-column label="触发条件" min-width="130">
          <template #default="{ row }"><span class="num">{{ ruleDesc(row as AlertDTO) }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-switch :model-value="row.enabled" @change="() => toggle(row as AlertDTO)" />
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="160">
          <template #default="{ row }"><span class="dim">{{ fmtDateTime(row.createdAt) }}</span></template>
        </el-table-column>
        <el-table-column label="" width="80" align="right">
          <template #default="{ row }">
            <el-button text size="small" type="danger" @click="remove(row as AlertDTO)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && alerts.length"
        :items="alerts"
        row-key="id"
        :primary="(r) => r.fundName"
        :secondary="(r) => r.fundCode"
        :fields="[
          { label: '盯什么', value: (r) => metricLabel(r) },
          { label: '触发条件', value: (r) => ruleDesc(r) },
          { label: '创建时间', value: (r) => fmtDateTime(r.createdAt), full: true },
        ]"
      >
        <template #badge="{ row }">
          <el-switch :model-value="row.enabled" @change="() => toggle(row as AlertDTO)" />
        </template>
        <template #actions="{ row }">
          <el-button text size="small" type="danger" @click="remove(row as AlertDTO)">删除</el-button>
        </template>
      </DataCards>
      <el-empty v-else-if="!loading" description="还没有提醒规则，建一条，让灯先亮起来">
        <el-button type="primary" @click="openDialog">新建提醒</el-button>
      </el-empty>
    </section>

    <section class="panel">
      <h3 class="panel-title">触发记录</h3>
      <el-table v-if="!isMobile && events.length" :data="events" size="small">
        <el-table-column label="触发时间" width="170">
          <template #default="{ row }"><span class="num dim">{{ fmtDateTime(row.triggeredAt) }}</span></template>
        </el-table-column>
        <el-table-column label="基金" min-width="120">
          <template #default="{ row }"><span class="num">{{ row.fundCode }}</span></template>
        </el-table-column>
        <el-table-column label="指标" min-width="110">
          <template #default="{ row }">{{ metricLabel(row as AlertEventDTO) }}</template>
        </el-table-column>
        <el-table-column label="事件" width="100">
          <template #default="{ row }">
            <el-tag :type="row.state === 'entered' ? 'warning' : 'success'" effect="dark" size="small" disable-transitions>
              {{ row.state === 'entered' ? '到线' : '回线内' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="当时值 / 阈值" min-width="140">
          <template #default="{ row }">
            <span class="num">{{ row.payload?.value ?? '--' }} / {{ row.payload?.threshold ?? '--' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="投递" min-width="110">
          <template #default="{ row }">
            <span v-if="row.deliveries.length" class="dim">{{ deliveriesText(row as AlertEventDTO) }}</span>
            <span v-else class="dim">--</span>
          </template>
        </el-table-column>
      </el-table>
      <DataCards
        v-else-if="isMobile && events.length"
        :items="events"
        row-key="id"
        :primary="(r) => `${r.fundCode} · ${metricLabel(r)}`"
        :secondary="(r) => fmtDateTime(r.triggeredAt)"
        :fields="[
          { label: '当时值 / 阈值', value: (r) => `${r.payload?.value ?? '--'} / ${r.payload?.threshold ?? '--'}` },
          { label: '投递', value: (r) => (r.deliveries.length ? deliveriesText(r) : '--') },
        ]"
      >
        <template #badge="{ row }">
          <el-tag :type="row.state === 'entered' ? 'warning' : 'success'" effect="dark" size="small" disable-transitions>
            {{ row.state === 'entered' ? '到线' : '回线内' }}
          </el-tag>
        </template>
      </DataCards>
      <p v-else class="panel-note">暂无触发记录。灯不亮，就是最好的消息。</p>
    </section>

    <el-dialog v-model="dialogVisible" title="新建提醒规则" width="440px">
      <el-form label-width="84px" label-position="left">
        <el-form-item label="基金" required>
          <el-select v-model="form.fundCode" filterable placement="bottom-start" :teleported="false" placeholder="选择或搜索基金" style="width: 100%">
            <el-option v-for="f in funds" :key="f.code" :label="`${f.name}（${f.code}）`" :value="f.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="盯什么" required>
          <el-select v-model="form.metric" placement="bottom-start" :teleported="false" style="width: 100%" @change="onMetricChange">
            <el-option-group v-for="g in metricOptions" :key="g.group" :label="g.group">
              <el-option v-for="m in g.options" :key="m.value" :label="m.label" :value="m.value" />
            </el-option-group>
          </el-select>
        </el-form-item>
        <el-form-item label="方向" required>
          <el-radio-group v-model="form.direction">
            <el-radio-button v-for="d in directionOptions" :key="d.value" :value="d.value">{{ d.label }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="阈值" required>
          <el-input-number v-model="form.threshold" :min="0" :precision="metricMeta.precision" :controls="false" style="width: 160px" />
        </el-form-item>
      </el-form>
      <p class="hint">{{ thresholdHint }}</p>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submit">创建规则</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.dim { color: var(--ink-dim); }
.hint { margin: 0 0 4px 84px; font-size: 12px; color: var(--ink-faint); }

@media (max-width: 768px) {
  .hint { margin: 8px 0 0; }
  .panel { margin-bottom: 14px; }
}
</style>
