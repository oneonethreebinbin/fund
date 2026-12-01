<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { ElMessageBox } from 'element-plus/es/components/message-box/index';
import { Odometer, Wallet, Bell, User, Calendar, TrendCharts, Menu, ArrowLeft, Close, Search, Monitor } from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

/* 手机端导航抽屉 */
const drawerOpen = ref(false);

const menus = [
  { name: 'dashboard', label: '信号仪表盘', icon: Odometer },
  { name: 'monitor', label: '监控大屏', icon: Monitor },
  { name: 'holdings', label: '持仓与流水', icon: Wallet },
  { name: 'discover', label: '发现基金', icon: Search },
  { name: 'dca', label: '定投计划', icon: Calendar },
  { name: 'digest', label: '盯守日报', icon: TrendCharts },
  { name: 'alerts', label: '提醒设置', icon: Bell },
  { name: 'profile', label: '个人中心', icon: User },
];

const activeMenu = computed(() => {
  if (route.name === 'fund-detail') return 'holdings';
  return (route.name as string) ?? 'dashboard';
});

const pageTitle = computed(() => (route.meta.title as string) ?? '');

watch(
  () => route.fullPath,
  () => {
    drawerOpen.value = false;
  }
);

async function handleLogout() {
  try {
    await ElMessageBox.confirm('退出后需要重新登录才能查看数据。', '确认退出登录？', {
      confirmButtonText: '退出',
      cancelButtonText: '再看看',
      type: 'warning',
    });
    auth.logout();
    drawerOpen.value = false;
    ElMessage.success('已退出登录');
    router.replace({ name: 'login' });
  } catch {
    /* 用户取消 */
  }
}

function goBack() {
  if (window.history.length > 1) router.back();
  else router.replace({ name: 'holdings' });
}
</script>

<template>
  <div class="layout">
    <aside class="side">
      <div class="brand">
        <span class="brand-lamp" aria-hidden="true"></span>
        <div class="brand-text">
          <strong>基金监测</strong>
          <span>只给信号 · 不给决策</span>
        </div>
      </div>
      <nav class="nav">
        <router-link
          v-for="m in menus"
          :key="m.name"
          :to="{ name: m.name }"
          class="nav-item"
          :class="{ active: activeMenu === m.name }"
        >
          <el-icon :size="16"><component :is="m.icon" /></el-icon>
          <span>{{ m.label }}</span>
        </router-link>
      </nav>
      <div class="side-foot">
        <div class="who">
          <span class="who-name">{{ auth.user?.displayName || auth.user?.username }}</span>
          <span class="who-id">@{{ auth.user?.username }}</span>
        </div>
        <el-button text class="logout" @click="handleLogout">退出登录</el-button>
      </div>
    </aside>

    <!-- 手机端：抽屉导航 -->
    <el-drawer
      v-model="drawerOpen"
      direction="ltr"
      size="272px"
      :with-header="false"
      class="nav-drawer"
    >
      <div class="drawer-body">
        <div class="drawer-head">
          <div class="brand">
            <span class="brand-lamp" aria-hidden="true"></span>
            <div class="brand-text">
              <strong>基金监测</strong>
              <span>只给信号 · 不给决策</span>
            </div>
          </div>
          <button class="icon-btn drawer-close" type="button" aria-label="关闭导航" @click="drawerOpen = false">
            <el-icon :size="18"><Close /></el-icon>
          </button>
        </div>
        <nav class="nav">
          <router-link
            v-for="m in menus"
            :key="m.name"
            :to="{ name: m.name }"
            class="nav-item"
            :class="{ active: activeMenu === m.name }"
            @click="drawerOpen = false"
          >
            <el-icon :size="17"><component :is="m.icon" /></el-icon>
            <span>{{ m.label }}</span>
          </router-link>
        </nav>
        <div class="side-foot">
          <div class="who">
            <span class="who-name">{{ auth.user?.displayName || auth.user?.username }}</span>
            <span class="who-id">@{{ auth.user?.username }}</span>
          </div>
          <el-button text class="logout" @click="handleLogout">退出登录</el-button>
        </div>
      </div>
    </el-drawer>

    <main class="main">
      <header class="topbar">
        <div class="topbar-left">
          <button class="icon-btn menu-btn" type="button" aria-label="打开导航" @click="drawerOpen = true">
            <el-icon :size="20"><Menu /></el-icon>
          </button>
          <button
            v-if="route.name === 'fund-detail'"
            class="icon-btn back-btn"
            type="button"
            aria-label="返回上一页"
            @click="goBack"
          >
            <el-icon :size="18"><ArrowLeft /></el-icon>
          </button>
          <h1 class="topbar-title">{{ pageTitle }}</h1>
        </div>
        <router-link v-if="auth.user" :to="{ name: 'profile' }" class="topbar-user">
          <span class="topbar-avatar">{{ (auth.user.displayName || auth.user.username || '?').slice(0, 1) }}</span>
          <span class="topbar-name">{{ auth.user.displayName || auth.user.username }}</span>
        </router-link>
      </header>
      <router-view v-slot="{ Component }">
        <transition name="rise" mode="out-in">
          <component :is="Component" />
        </transition>
      </router-view>
    </main>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  height: 100%;
}

.side {
  width: 216px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border-right: 1px solid var(--line);
  padding: 20px 14px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 8px 20px;
}

.brand-lamp {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--signal);
  animation: lamp-breathe 3.2s ease-in-out infinite;
}

@keyframes lamp-breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.brand-text { display: flex; flex-direction: column; line-height: 1.3; }
.brand-text strong { font-size: 16px; letter-spacing: 0.04em; }
.brand-text span { font-size: 11px; color: var(--ink-faint); }

.nav { display: flex; flex-direction: column; gap: 4px; flex: 1; }

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius);
  color: var(--ink-dim);
  text-decoration: none;
  font-size: 14px;
  transition: background 0.18s ease, color 0.18s ease, transform 0.18s ease;
}

.nav-item:hover {
  background: var(--panel-2);
  color: var(--ink);
  transform: translateX(2px);
}

.nav-item.active {
  background: var(--ink);
  color: #ffffff;
  font-weight: 600;
}

.side-foot { border-top: 1px solid var(--line); padding-top: 14px; }
.who { display: flex; flex-direction: column; padding: 0 8px; }
.who-name { font-size: 13px; color: var(--ink); }
.who-id { font-size: 11px; color: var(--ink-faint); }
.logout { margin-top: 8px; width: 100%; color: var(--ink-dim); }
.logout:hover { color: var(--up); }

.main { flex: 1; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; }

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 28px 0;
  position: sticky;
  top: 0;
  z-index: 5;
  background: linear-gradient(rgba(242, 245, 250, 0.94) 78%, transparent);
  pointer-events: none;
}

.topbar-left { display: flex; align-items: center; gap: 8px; min-width: 0; }

.topbar-title { margin: 0; font-size: 19px; font-weight: 700; letter-spacing: 0.01em; pointer-events: auto; }

.icon-btn {
  display: none;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink-dim);
  cursor: pointer;
  pointer-events: auto;
  transition: background 0.18s ease, color 0.18s ease;
}
.icon-btn:hover { background: var(--panel-2); color: var(--ink); }
.icon-btn:active { background: var(--accent-soft); color: var(--accent); }

.topbar-user {
  display: flex; align-items: center; gap: 8px;
  text-decoration: none; color: var(--ink-dim);
  pointer-events: auto;
  transition: color 0.18s ease;
}
.topbar-user:hover { color: var(--ink); }
.topbar-avatar {
  width: 28px; height: 28px; border-radius: 50%;
  background: var(--accent-soft); color: var(--accent);
  display: grid; place-items: center;
  font-family: var(--font-num); font-weight: 600;
}
.topbar-name { font-size: 13px; }

/* 抽屉内部 */
.drawer-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 20px 14px calc(20px + env(safe-area-inset-bottom));
}

.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.drawer-head .brand { padding-bottom: 16px; }
.drawer-close { display: grid; flex-shrink: 0; }

@media (max-width: 900px) {
  .side { display: none; }
  .menu-btn { display: grid; }
  .back-btn { display: grid; }
  .main { padding-bottom: env(safe-area-inset-bottom); }
  .topbar {
    padding: 10px 12px;
    background: var(--bg);
    border-bottom: 1px solid var(--line);
  }
  .topbar-title { font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .topbar-name { display: none; }
  .topbar-avatar { width: 32px; height: 32px; font-size: 14px; }
}
</style>

<style>
/* 抽屉是 teleport 到 body 的，内部 padding 需全局覆盖 */
.nav-drawer .el-drawer__body { padding: 0; }
</style>
