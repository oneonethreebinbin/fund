<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { api } from '@/api';
import type { FundCatalogItemDTO, HotFundItemDTO } from '@/api/types';
import { fmtMoney, fmtPct, toneClass, FUND_TYPE_LABEL } from '@/utils/format';
import { useIsMobile } from '@/composables/useIsMobile';

const router = useRouter();
const isMobile = useIsMobile();

/* ---------- 热门榜 ---------- */
const activeTab = ref<'hot' | 'catalog'>('hot');
const hotLoading = ref(false);
const hotSort = ref<'y1' | 'ytd' | 'm3'>('y1');
const hotType = ref('all');
const hotPage = ref(1);
const HOT_PAGE_SIZE = 20;
const hotTotal = ref(0);
const hotUpdatedAt = ref('');
const hotItems = ref<HotFundItemDTO[]>([]);
const addingCode = ref('');

const HOT_SORTS = [
  { value: 'y1', label: '近1年' },
  { value: 'ytd', label: '今年以来' },
  { value: 'm3', label: '近3月' },
];
// value 为东财 ft 类型码
const HOT_TYPES = [
  { value: 'all', label: '全部' },
  { value: 'gp', label: '股票型' },
  { value: 'hh', label: '混合型' },
  { value: 'zq', label: '债券型' },
  { value: 'zs', label: '指数型' },
  { value: 'qdii', label: 'QDII' },
  { value: 'fof', label: 'FOF' },
  { value: 'hb', label: '货币型' },
];

async function loadHot() {
  hotLoading.value = true;
  try {
    const r = await api.hotFunds({ ft: hotType.value, sort: hotSort.value, page: hotPage.value, pageSize: HOT_PAGE_SIZE });
    hotItems.value = r.items;
    hotTotal.value = r.total;
    hotUpdatedAt.value = new Date(r.updatedAt).toLocaleString('zh-CN', { hour12: false });
  } finally {
    hotLoading.value = false;
  }
}

function changeHotSort(v: 'y1' | 'ytd' | 'm3') {
  hotSort.value = v;
  hotPage.value = 1;
  loadHot();
}

function changeHotType(v: string) {
  hotType.value = v;
  hotPage.value = 1;
  loadHot();
}

function changeHotPage(p: number) {
  hotPage.value = p;
  loadHot();
}

/* ---------- 基金库 ---------- */
const searchLoading = ref(false);
const searchKey = ref('');
const searchType = ref('');
const searchPage = ref(1);
const SEARCH_PAGE_SIZE = 20;
const searchTotal = ref(0);
const searchItems = ref<FundCatalogItemDTO[]>([]);
let searchTimer: ReturnType<typeof setTimeout> | undefined;

async function loadSearch() {
  searchLoading.value = true;
  try {
    const r = await api.searchFunds({
      key: searchKey.value || undefined,
      type: searchType.value || undefined,
      page: searchPage.value,
      pageSize: SEARCH_PAGE_SIZE,
    });
    searchItems.value = r.items;
    searchTotal.value = r.total;
  } finally {
    searchLoading.value = false;
  }
}

watch([searchKey, searchType], () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchPage.value = 1;
    loadSearch();
  }, 300);
});

function changeSearchPage(p: number) {
  searchPage.value = p;
  loadSearch();
}

/* ---------- 添加监测 ---------- */
async function addMonitor(code: string) {
  addingCode.value = code;
  try {
    const r = await api.addFund(code);
    const navText = r.navCount ? `回填净值 ${r.navCount} 天` : '净值将由每日同步任务补齐';
    ElMessage.success(`已添加 ${r.fund.name}，${navText}`);
    const hot = hotItems.value.find((i) => i.code === code);
    if (hot) hot.inMonitor = true;
    const cat = searchItems.value.find((i) => i.code === code);
    if (cat) cat.inMonitor = true;
  } finally {
    addingCode.value = '';
  }
}

function goDetail(code: string) {
  router.push({ name: 'fund-detail', params: { code } });
}

onMounted(() => {
  loadHot();
  loadSearch();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2 class="page-title">发现基金</h2>
        <p class="page-sub">热门榜展示公开历史收益数据，仅供信息参考，不构成任何建议</p>
      </div>
    </div>

    <el-tabs v-model="activeTab" class="discovery-tabs">
      <!-- 热门榜 -->
      <el-tab-pane label="热门榜" name="hot">
        <section class="panel">
          <div class="hot-filters">
            <el-radio-group :model-value="hotSort" @update:model-value="changeHotSort($event as 'y1' | 'ytd' | 'm3')">
              <el-radio-button v-for="s in HOT_SORTS" :key="s.value" :value="s.value">{{ s.label }}</el-radio-button>
            </el-radio-group>
            <el-radio-group :model-value="hotType" @update:model-value="changeHotType($event as string)">
              <el-radio-button v-for="t in HOT_TYPES" :key="t.value" :value="t.value">{{ t.label }}</el-radio-button>
            </el-radio-group>
          </div>

          <el-table
            :data="hotItems"
            v-loading="hotLoading"
            :size="isMobile ? 'small' : 'default'"
            :highlight-current-row="false"
          >
            <el-table-column label="基金" min-width="240">
              <template #default="{ row }">
                <button class="fund-cell" type="button" @click="goDetail(row.code)" :disabled="!row.inMonitor">
                  <b>{{ row.name }}</b>
                  <span class="num sub">{{ row.code }}<template v-if="row.typeText"> · {{ row.typeText }}</template></span>
                </button>
              </template>
            </el-table-column>
            <el-table-column label="单位净值" width="110" align="right">
              <template #default="{ row }">
                <span class="num">{{ row.unitNav === null ? '--' : fmtMoney(row.unitNav, 4) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="日涨跌" width="100" align="right">
              <template #default="{ row }">
                <span class="num" :class="toneClass(row.dayPct)">{{ fmtPct(row.dayPct) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="近3月" width="95" align="right">
              <template #default="{ row }">
                <span class="num" :class="toneClass(row.m3Pct)">{{ fmtPct(row.m3Pct) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="近6月" width="95" align="right">
              <template #default="{ row }">
                <span class="num" :class="toneClass(row.m6Pct)">{{ fmtPct(row.m6Pct) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="近1年" width="95" align="right">
              <template #default="{ row }">
                <span class="num" :class="toneClass(row.y1Pct)">{{ fmtPct(row.y1Pct) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="今年以来" width="105" align="right">
              <template #default="{ row }">
                <span class="num" :class="toneClass(row.ytdPct)">{{ fmtPct(row.ytdPct) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="110" fixed="right">
              <template #default="{ row }">
                <el-button v-if="row.inMonitor" size="small" text type="primary" @click="goDetail(row.code)">去详情</el-button>
                <el-button v-else size="small" type="primary" plain :loading="addingCode === row.code" @click="addMonitor(row.code)">
                  加监测
                </el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-foot">
            <el-pagination
              :current-page="hotPage"
              :page-size="HOT_PAGE_SIZE"
              :total="hotTotal"
              layout="prev, pager, next"
              :pager-count="isMobile ? 5 : 9"
              @current-change="changeHotPage"
            />
            <span class="num sub">数据时间 {{ hotUpdatedAt }}</span>
          </div>
        </section>
      </el-tab-pane>

      <!-- 基金库 -->
      <el-tab-pane label="基金库" name="catalog">
        <section class="panel">
          <div class="catalog-filters">
            <el-input
              v-model="searchKey"
              placeholder="代码 / 名称 / 拼音，如 110022、白酒、hxczhh"
              clearable
              class="catalog-key"
            />
            <el-select v-model="searchType" class="catalog-type" placeholder="全部类型" clearable :teleported="false">
              <el-option v-for="(label, key) in FUND_TYPE_LABEL" :key="key" :label="label" :value="key" />
            </el-select>
          </div>

          <el-table :data="searchItems" v-loading="searchLoading" :size="isMobile ? 'small' : 'default'">
            <el-table-column label="基金" min-width="260">
              <template #default="{ row }">
                <button class="fund-cell" type="button" @click="goDetail(row.code)" :disabled="!row.inMonitor">
                  <b>{{ row.name }}</b>
                  <span class="num sub">{{ row.code }}<template v-if="row.typeText"> · {{ row.typeText }}</template></span>
                </button>
              </template>
            </el-table-column>
            <el-table-column label="类型" width="110">
              <template #default="{ row }">{{ FUND_TYPE_LABEL[row.type] ?? row.type }}</template>
            </el-table-column>
            <el-table-column label="操作" width="110" fixed="right">
              <template #default="{ row }">
                <el-button v-if="row.inMonitor" size="small" text type="primary" @click="goDetail(row.code)">去详情</el-button>
                <el-button v-else size="small" type="primary" plain :loading="addingCode === row.code" @click="addMonitor(row.code)">
                  加监测
                </el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-foot">
            <el-pagination
              :current-page="searchPage"
              :page-size="SEARCH_PAGE_SIZE"
              :total="searchTotal"
              layout="prev, pager, next"
              :pager-count="isMobile ? 5 : 9"
              @current-change="changeSearchPage"
            />
            <span class="num sub">共 {{ searchTotal }} 只</span>
          </div>
        </section>
      </el-tab-pane>
    </el-tabs>

    <p class="disclaimer">榜单与检索数据来自天天基金公开接口，展示的是历史净值表现；历史收益不代表未来，本页不提供任何买卖建议。</p>
  </div>
</template>

<style scoped>
.discovery-tabs { margin-bottom: 4px; }
.discovery-tabs :deep(.el-tabs__header) { margin-bottom: 14px; }
.hot-filters,
.catalog-filters { display: flex; align-items: center; gap: 10px 18px; flex-wrap: wrap; margin-bottom: 14px; }

.fund-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  background: none;
  border: none;
  padding: 0;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
  text-align: left;
}
.fund-cell b { font-weight: 600; line-height: 1.4; }
.fund-cell:hover b { color: var(--accent); }
.fund-cell:disabled { cursor: default; }
.fund-cell:disabled:hover b { color: var(--ink); }
.sub { font-size: 11px; color: var(--ink-faint); }

.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 14px;
}
.disclaimer { margin: 0; font-size: 12px; color: var(--ink-dim); line-height: 1.7; }

@media (max-width: 768px) {
  .catalog-key { width: 100%; }
  .catalog-type { width: 140px; }
}
</style>
