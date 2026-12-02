<script setup lang="ts">
import { reactive, ref } from 'vue';
import { ElMessage } from 'element-plus/es/components/message/index';
import type { FormInstance, FormRules } from 'element-plus';
import { useRouter } from 'vue-router';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const router = useRouter();
const displayName = ref(auth.user?.displayName ?? '');
const savingProfile = ref(false);

const pwdFormRef = ref<FormInstance>();
const savingPwd = ref(false);
const pwdForm = reactive({ oldPassword: '', newPassword: '', confirm: '' });

const pwdRules: FormRules = {
  oldPassword: [{ required: true, message: '请输入原密码', trigger: 'blur' }],
  newPassword: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    { min: 6, message: '新密码至少 6 位', trigger: 'blur' },
  ],
  confirm: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== pwdForm.newPassword) callback(new Error('两次输入的密码不一致'));
        else callback();
      },
      trigger: 'blur',
    },
  ],
};

async function saveProfile() {
  if (!displayName.value.trim()) return ElMessage.warning('昵称不能为空');
  savingProfile.value = true;
  try {
    await api.updateProfile({ displayName: displayName.value.trim() });
    await auth.refreshUser();
    ElMessage.success('昵称已保存');
  } finally {
    savingProfile.value = false;
  }
}

async function savePassword() {
  const valid = await pwdFormRef.value?.validate().catch(() => false);
  if (!valid) return;
  savingPwd.value = true;
  try {
    await api.changePassword({ oldPassword: pwdForm.oldPassword, newPassword: pwdForm.newPassword });
    ElMessage.success('密码已修改，请重新登录');
    // 改密码会令旧 token 立即失效，退出并跳转登录
    auth.logout();
    router.push({ name: 'login' });
  } finally {
    savingPwd.value = false;
  }
}
</script>

<template>
  <div class="page profile">
    <div class="page-head">
      <div>
        <h2 class="page-title">个人中心</h2>
        <p class="page-sub">账号信息与安全设置</p>
      </div>
    </div>

    <div class="two-col">
      <section class="panel">
        <h3 class="panel-title">账号信息</h3>
        <div class="info-rows">
          <div class="info-row">
            <span class="info-label">用户名</span>
            <span class="num">{{ auth.user?.username }}</span>
          </div>
          <div class="info-row">
            <span class="info-label">注册时间</span>
            <span class="num dim">{{ auth.user?.createdAt?.slice(0, 10) }}</span>
          </div>
          <div class="info-row">
            <span class="info-label">昵称</span>
            <div class="info-edit">
              <el-input v-model="displayName" maxlength="20" class="nick-input" />
              <el-button type="primary" plain :loading="savingProfile" @click="saveProfile">保存</el-button>
            </div>
          </div>
        </div>
      </section>

      <section class="panel">
        <h3 class="panel-title">修改密码</h3>
        <el-form ref="pwdFormRef" :model="pwdForm" :rules="pwdRules" label-width="84px" label-position="left">
          <el-form-item label="原密码" required>
            <el-input v-model="pwdForm.oldPassword" type="password" show-password autocomplete="current-password" />
          </el-form-item>
          <el-form-item label="新密码" required prop="newPassword">
            <el-input v-model="pwdForm.newPassword" type="password" show-password autocomplete="new-password" />
          </el-form-item>
          <el-form-item label="确认密码" required prop="confirm">
            <el-input v-model="pwdForm.confirm" type="password" show-password autocomplete="new-password" />
          </el-form-item>
          <el-button type="primary" :loading="savingPwd" @click="savePassword">修改密码</el-button>
        </el-form>
      </section>
    </div>

    <section class="panel">
      <h3 class="panel-title">关于这套系统</h3>
      <p class="about-line">只给信号，不给决策——系统产出「到线了」的提示，不产出「该买/该卖」的指令。</p>
      <p class="about-line">不预测收益，不推荐时机；所有行情数据来自公开接口，估值与指标计算不构成投资建议。</p>
      <p class="about-line dim">个人自用的监测工具：持仓由交易流水投影计算，净值来自收盘数据，盘中不做任何估值推断。</p>
    </section>
  </div>
</template>

<style scoped>
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
.info-rows { display: flex; flex-direction: column; gap: 16px; }
.info-row { display: flex; align-items: center; gap: 12px; }
.info-label { width: 60px; color: var(--ink-dim); font-size: 13px; }
.info-edit { display: flex; gap: 8px; }
.nick-input { width: 180px; }
.dim { color: var(--ink-dim); }
.about-line { margin: 0 0 8px; color: var(--ink); font-size: 13px; }
.about-line.dim { color: var(--ink-dim); }

@media (max-width: 900px) {
  .two-col { grid-template-columns: 1fr; }
}

@media (max-width: 768px) {
  .info-row { flex-wrap: wrap; gap: 6px 12px; }
  .info-edit { flex: 1 1 100%; }
  .nick-input { width: 100%; }
  .info-edit .el-button { flex-shrink: 0; }
}
</style>
