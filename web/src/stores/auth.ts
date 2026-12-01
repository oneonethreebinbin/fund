import { defineStore } from 'pinia';
import { api } from '@/api';
import { getToken, setToken } from '@/api/http';
import type { PublicUserDTO } from '@/api/types';

const USER_KEY = 'fund_monitor_user';

function loadStoredUser(): PublicUserDTO | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as PublicUserDTO) : null;
  } catch {
    return null;
  }
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: getToken(),
    user: loadStoredUser() as PublicUserDTO | null,
  }),
  getters: {
    isLoggedIn: (s) => Boolean(s.token),
  },
  actions: {
    async login(username: string, password: string) {
      const res = await api.login({ username, password });
      this.setSession(res.token, res.user);
      return res.user;
    },
    async register(username: string, password: string, displayName?: string) {
      const res = await api.register({ username, password, displayName });
      this.setSession(res.token, res.user);
      return res.user;
    },
    setSession(token: string, user: PublicUserDTO) {
      this.token = token;
      this.user = user;
      setToken(token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    },
    /** 登出：清空本地缓存与 Token，路由守卫负责跳转登录页 */
    logout() {
      this.token = null;
      this.user = null;
      setToken(null);
      localStorage.removeItem(USER_KEY);
    },
    async refreshUser() {
      if (!this.token) return;
      const user = await api.me();
      this.user = user;
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    },
  },
});
