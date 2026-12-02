import { ElMessage } from 'element-plus/es/components/message/index';

/** 错误码 → 中文文案 */
const ERROR_TEXT: Record<string, string> = {
  UNAUTHORIZED: '登录状态已过期，请重新登录',
  VALIDATION_ERROR: '填写的内容有误，请检查后重试',
  NOT_FOUND: '请求的内容不存在',
  CONFLICT: '内容冲突，请刷新后重试',
  UPSTREAM_ERROR: '数据源暂时不可用，稍后再试',
  INTERNAL_ERROR: '服务器开小差了，稍后再试',
};

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: unknown
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

/** 并发请求同时 401 时只触发一次登出跳转，1 秒后复位 */
let unauthorizedFired = false;

const TOKEN_KEY = 'fund_monitor_token';

/**
 * API 基地址：默认空串（同源相对路径，本地走 vite 代理）。
 *
 * 生产只有两种联通方式，且只应启用其中一条：
 *   方式 A（推荐）：构建时设置 VITE_API_BASE=https://<后端域名>，前端直连后端，跨域走 CORS；
 *   方式 B：不设 VITE_API_BASE，请求同源 /api，由 web/public/_redirects 反向代理到后端。
 * 两者同时配置时以 VITE_API_BASE 为准（方式 A 优先），_redirects 只是兜底。
 */
const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

/** 拼接 API 完整地址：API_BASE 为空时退化为同源相对路径 */
export function apiUrl(path: string): string {
  return new URL(API_BASE + path, window.location.origin).toString();
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined | null>;
  /** 上传后端后不弹默认错误提示 */
  silent?: boolean;
  /** 超时毫秒数，默认 15000；净值回填等慢请求可调大 */
  timeout?: number;
}

/** 类型化 fetch 封装：统一 token、错误映射、超时；4xx 不重试 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(apiUrl(path));
  for (const [k, v] of Object.entries(options.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout ?? 15000);
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch {
    if (!options.silent) ElMessage.error('网络连接失败，请检查服务是否在线');
    throw new ApiError('OFFLINE', '网络连接失败', 0);
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) {
    setToken(null);
    if (!unauthorizedFired) {
      unauthorizedFired = true;
      window.setTimeout(() => { unauthorizedFired = false; }, 1000);
      onUnauthorized?.();
    }
    throw new ApiError('UNAUTHORIZED', ERROR_TEXT.UNAUTHORIZED!, 401);
  }

  if (!res.ok) {
    let code = 'INTERNAL_ERROR';
    let message = ERROR_TEXT.INTERNAL_ERROR!;
    let details: unknown;
    try {
      const data = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
      if (data.error?.code) code = data.error.code;
      if (data.error?.message) message = data.error.message;
      details = data.error?.details;
    } catch {
      /* 非 JSON 响应，保留默认文案 */
    }
    // 校验错误把字段详情拼出来
    if (code === 'VALIDATION_ERROR' && Array.isArray(details)) {
      const list = details as { field: string; message: string }[];
      if (list.length) message = `${message}：${list.map((d) => d.message).join('；')}`;
    }
    if (!options.silent) ElMessage.error(message);
    throw new ApiError(code, message, res.status, details);
  }

  return (await res.json()) as T;
}
