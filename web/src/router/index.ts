import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue'), meta: { public: true } },
    { path: '/register', name: 'register', component: () => import('@/views/RegisterView.vue'), meta: { public: true } },
    {
      path: '/',
      component: () => import('@/layouts/AppLayout.vue'),
      children: [
        { path: '', name: 'dashboard', component: () => import('@/views/DashboardView.vue'), meta: { title: '信号仪表盘' } },
        { path: 'monitor', name: 'monitor', component: () => import('@/views/MonitorView.vue'), meta: { title: '监控大屏' } },
        { path: 'holdings', name: 'holdings', component: () => import('@/views/HoldingsView.vue'), meta: { title: '持仓与流水' } },
        { path: 'discover', name: 'discover', component: () => import('@/views/DiscoveryView.vue'), meta: { title: '发现基金' } },
        { path: 'dca', name: 'dca', component: () => import('@/views/DcaView.vue'), meta: { title: '定投计划' } },
        { path: 'digest', name: 'digest', component: () => import('@/views/DigestView.vue'), meta: { title: '盯守日报' } },
        { path: 'funds/:code', name: 'fund-detail', component: () => import('@/views/FundDetailView.vue'), meta: { title: '基金详情' } },
        { path: 'alerts', name: 'alerts', component: () => import('@/views/AlertsView.vue'), meta: { title: '提醒设置' } },
        { path: 'profile', name: 'profile', component: () => import('@/views/ProfileView.vue'), meta: { title: '个人中心' } },
        { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('@/views/NotFoundView.vue'), meta: { title: '页面不存在' } },
      ],
    },
  ],
});

/** 全局权限拦截：未登录跳登录页；登录后访问登录页跳首页 */
router.beforeEach((to) => {
  const auth = useAuthStore();
  if (!to.meta.public && !auth.isLoggedIn) {
    return { name: 'login', query: { redirect: to.fullPath } };
  }
  if (to.name === 'login' && auth.isLoggedIn) {
    return { name: 'dashboard' };
  }
  document.title = to.meta.title ? `${to.meta.title} · 基金监测` : '基金监测';
  return true;
});

export default router;
