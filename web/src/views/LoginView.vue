<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import type { FormInstance, FormRules } from 'element-plus';
import { User, Lock } from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';
import { ApiError } from '@/api/http';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();

const formRef = ref<FormInstance>();
const loading = ref(false);
const form = reactive({ username: '', password: '' });

const rules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { pattern: /^[a-zA-Z0-9_]{3,20}$/, message: '3-20 位字母、数字或下划线', trigger: 'blur' },
  ],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 6, message: '密码至少 6 位', trigger: 'blur' },
  ],
};

async function submit() {
  const valid = await formRef.value?.validate().catch(() => false);
  if (!valid) return;
  loading.value = true;
  try {
    const user = await auth.login(form.username, form.password);
    ElMessage.success(`欢迎回来，${user.displayName || user.username}`);
    const redirect = (route.query.redirect as string) || '/';
    router.replace(redirect);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'OFFLINE') {
      ElMessage.error('服务未启动或网络不可用，请先启动后端服务');
    } else if (err instanceof ApiError) {
      ElMessage.error(err.message);
    } else {
      ElMessage.error('登录失败，请稍后再试');
    }
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <div class="auth-panel">
      <div class="auth-side">
        <div class="lamps" aria-hidden="true">
          <span class="lamp on"></span><span class="lamp"></span><span class="lamp"></span>
          <span class="lamp"></span><span class="lamp"></span>
        </div>
        <h1 class="auth-slogan">到线了，<br />看灯就知道。</h1>
        <p class="auth-desc">
          净值、回撤、涨跌、调仓异动，系统替你盯着；越过阈值就亮灯提醒。
          买卖决策，始终由你自己做。
        </p>
        <p class="auth-note">信号仅供参考，不构成投资建议</p>
      </div>

      <div class="auth-form-wrap">
        <h2 class="auth-title">登录</h2>
        <p class="auth-sub">进入你的持仓信号面板</p>
        <el-alert
          v-if="route.query.expired"
          type="warning"
          :closable="false"
          title="登录状态已过期，请重新登录"
          class="expired-tip"
        />
        <el-form ref="formRef" :model="form" :rules="rules" size="large" @keyup.enter="submit">
          <el-form-item prop="username">
            <el-input v-model="form.username" placeholder="用户名" :prefix-icon="User" autocomplete="username" />
          </el-form-item>
          <el-form-item prop="password">
            <el-input
              v-model="form.password"
              type="password"
              placeholder="密码"
              :prefix-icon="Lock"
              show-password
              autocomplete="current-password"
            />
          </el-form-item>
          <el-button type="primary" class="auth-submit" :loading="loading" native-type="button" @click="submit">
            登录
          </el-button>
        </el-form>
        <p class="auth-switch">
          还没有账号？<router-link to="/register">注册一个</router-link>
        </p>
        <p class="auth-demo">演示账号：demo / demo123456</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.auth {
  min-height: 100%;
  display: grid;
  place-items: center;
  background: var(--bg);
  padding: 24px;
}

.auth-panel {
  display: grid;
  grid-template-columns: 1.1fr 1fr;
  width: min(880px, 100%);
  border: 1px solid var(--line);
  border-radius: 18px;
  overflow: hidden;
  background: var(--panel);
  box-shadow: 0 1px 2px rgba(11, 18, 32, 0.04), 0 32px 64px -32px rgba(11, 18, 32, 0.18);
}

.auth-side {
  background: var(--ink-deep);
  padding: 44px 40px;
  display: flex;
  flex-direction: column;
}

.lamps { display: flex; gap: 10px; margin-bottom: 28px; }
.lamp {
  width: 10px; height: 10px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.14);
  transition: background 0.3s;
}
.lamp.on { background: var(--signal); animation: lamp-breathe 3.2s ease-in-out infinite; }

@keyframes lamp-breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.auth-slogan {
  margin: 0 0 16px;
  font-size: 34px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #ffffff;
}

.auth-desc { margin: 0; color: #b9c4d8; font-size: 14px; max-width: 34em; }
.auth-note { margin-top: auto; padding-top: 32px; font-size: 12px; color: #7a88a3; }

.auth-form-wrap { padding: 44px 40px; }
.auth-title { margin: 0; font-size: 20px; }
.auth-sub { margin: 4px 0 24px; color: var(--ink-dim); font-size: 13px; }
.expired-tip { margin-bottom: 16px; }

.auth-submit { width: 100%; margin-top: 4px; }
.auth-switch { margin: 18px 0 0; font-size: 13px; color: var(--ink-dim); }
.auth-switch a { color: var(--accent); text-decoration: none; }
.auth-switch a:hover { text-decoration: underline; }
.auth-demo { margin: 10px 0 0; font-size: 12px; color: var(--ink-faint); }

@media (max-width: 720px) {
  .auth-panel { grid-template-columns: 1fr; width: 100%; }
  .auth-side { padding: 28px; }
  .auth-slogan { font-size: 26px; }
  .auth-note { padding-top: 20px; }
  .auth-form-wrap { padding: 28px; }
}

@media (max-width: 480px) {
  .auth { padding: 0; place-items: stretch; }
  .auth-panel {
    border: none;
    border-radius: 0;
    min-height: 100%;
    box-shadow: none;
  }
  .auth-side { padding: 32px 22px 24px; }
  .auth-slogan { font-size: 24px; margin-bottom: 10px; }
  .auth-desc { font-size: 13px; }
  .auth-form-wrap { padding: 24px 22px calc(28px + env(safe-area-inset-bottom)); }
  .auth-title { font-size: 19px; }
}
</style>
