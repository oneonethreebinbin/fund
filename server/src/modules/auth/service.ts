import bcrypt from 'bcryptjs';
import { ConflictError, UnauthorizedError, ValidationError } from '../../lib/errors.js';
import { authRepository } from './repository.js';
import { signToken } from '../../middleware/auth.js';
import { z } from 'zod';

export const registerSchema = z.object({
  username: z.string().regex(/^[a-zA-Z0-9_]{3,20}$/, '用户名需 3-20 位字母、数字或下划线'),
  password: z.string().min(6, '密码至少 6 位').max(64, '密码过长'),
  displayName: z.string().max(20).optional(),
});

export const loginSchema = z.object({
  username: z.string().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

export const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, '请输入原密码'),
  newPassword: z.string().min(6, '新密码至少 6 位').max(64, '密码过长'),
});

export interface PublicUser {
  id: number;
  username: string;
  displayName: string | null;
  createdAt: string;
}

function toPublicUser(row: { id: number; username: string; display_name: string | null; created_at: Date }): PublicUser {
  return { id: row.id, username: row.username, displayName: row.display_name, createdAt: row.created_at.toISOString() };
}

export const authService = {
  async register(input: z.infer<typeof registerSchema>) {
    const existing = await authRepository.findByUsername(input.username);
    if (existing) throw new ConflictError('用户名已被注册，请换一个');
    const hash = await bcrypt.hash(input.password, 10);
    const row = await authRepository.create(input.username, hash, input.displayName ?? input.username);
    return { token: signToken({ userId: row.id, username: row.username, ver: row.token_version }), user: toPublicUser(row) };
  },

  async login(input: z.infer<typeof loginSchema>) {
    const row = await authRepository.findByUsername(input.username);
    if (!row) throw new UnauthorizedError('用户名或密码错误');
    const ok = await bcrypt.compare(input.password, row.password_hash);
    if (!ok) throw new UnauthorizedError('用户名或密码错误');
    return { token: signToken({ userId: row.id, username: row.username, ver: row.token_version }), user: toPublicUser(row) };
  },

  async me(userId: number) {
    const row = await authRepository.findById(userId);
    if (!row) throw new UnauthorizedError('用户不存在，请重新登录');
    return toPublicUser(row);
  },

  async changePassword(userId: number, input: z.infer<typeof changePasswordSchema>) {
    if (input.oldPassword === input.newPassword) {
      throw new ValidationError([{ field: 'newPassword', message: '新密码不能与原密码相同' }]);
    }
    const row = await authRepository.findById(userId);
    if (!row) throw new UnauthorizedError();
    const ok = await bcrypt.compare(input.oldPassword, row.password_hash);
    if (!ok) throw new ValidationError([{ field: 'oldPassword', message: '原密码不正确' }]);
    const hash = await bcrypt.hash(input.newPassword, 10);
    await authRepository.updatePassword(userId, hash);
  },

  async updateProfile(userId: number, displayName: string) {
    await authRepository.updateProfile(userId, displayName);
  },
};
