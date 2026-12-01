<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import type { FormInstance, FormRules } from 'element-plus';
import { User, Lock } from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';
import { ApiError } from '@/api/http';

const router = useRouter();
const auth = useAuthStore();

const formRef = ref<FormInstance>();
const loading = ref(false);
const form = reactive({ username: '', displayName: '', password: '', confirm: '' });

const rules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { pattern: /^[a-zA-Z0-9_]{3,20}$/, message: '3-20 位字母、数字或下划线', trigger: 'blur' },
  ],
  displayName: [{ max: 20, message: '昵称最长 20 字', trigger: 'blur' }],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 6, message: '密码至少 6 位', trigger: 'blur' },
  ],
  confirm: [
    { required: true, message: '请再次输入密码', trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== form.password) callback(new Error('两次输入的密码不一致'));
        else callback();
      },
      trigger: 'blur',
    },
  ],
};

const canSubmit = computed(() => form.username && form.password && form.confirm);

async function submit() {
  const valid = await formRef.value?.validate().catch(() => false);
  if (!valid) return;
  loading.value = true;
  try {
    const user = await auth.register(form.username, form.password, form.displayName || undefined);
    ElMessage.success(`注册成功，欢迎 ${user.displayName || user.username}`);
    router.replace('/');
  } catch (err) {
    if (err instanceof ApiError) ElMessage.error(err.message);
    else ElMessage.error('注册失败，请稍后再试');
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <div class="auth-card panel">
      <h1 class="auth-title">注册账号</h1>
      <p class="auth-sub">创建账号后即可录入持仓、配置提醒</p>
      <el-form ref="formRef" :model="form" :rules="rules" size="large" @keyup.enter="submit">
        <el-form-item prop="username">
          <el-input v-model="form.username" placeholder="用户名（3-20 位字母数字）" :prefix-icon="User" autocomplete="username" />
        </el-form-item>
        <el-form-item prop="displayName">
          <el-input v-model="form.displayName" placeholder="昵称（可选）" maxlength="20" />
        </el-form-item>
        <el-form-item prop="password">
          <el-input v-model="form.password" type="password" placeholder="密码（至少 6 位）" :prefix-icon="Lock" show-password autocomplete="new-password" />
        </el-form-item>
        <el-form-item prop="confirm">
          <el-input v-model="form.confirm" type="password" placeholder="确认密码" :prefix-icon="Lock" show-password autocomplete="new-password" />
        </el-form-item>
        <el-button type="primary" class="submit" :loading="loading" :disabled="!canSubmit" @click="submit">注册</el-button>
      </el-form>
      <p class="switch">已有账号？<router-link to="/login">直接登录</router-link></p>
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
.auth-card { width: min(420px, 100%); border-radius: 18px; box-shadow: 0 1px 2px rgba(11, 18, 32, 0.04), 0 32px 64px -32px rgba(11, 18, 32, 0.18); }
.auth-title { margin: 0; font-size: 20px; }
.auth-sub { margin: 4px 0 24px; color: var(--ink-dim); font-size: 13px; }
.submit { width: 100%; }
.switch { margin: 16px 0 0; font-size: 13px; color: var(--ink-dim); text-align: center; }
.switch a { color: var(--accent); text-decoration: none; }
.switch a:hover { text-decoration: underline; }

@media (max-width: 480px) {
  .auth { padding: 12px; }
  .auth-card { width: 100%; padding: 20px 16px; border-radius: 14px; }
  .auth-sub { margin-bottom: 18px; }
}
</style>
