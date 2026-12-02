import { pool } from '../../db/pool.js';

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  display_name: string | null;
  token_version: number;
  created_at: Date;
}

export const authRepository = {
  async findByUsername(username: string): Promise<UserRow | null> {
    const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE username = $1', [username]);
    return rows[0] ?? null;
  },

  async findById(id: number): Promise<UserRow | null> {
    const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] ?? null;
  },

  async create(username: string, passwordHash: string, displayName: string | null): Promise<UserRow> {
    const { rows } = await pool.query<UserRow>(
      'INSERT INTO users (username, password_hash, display_name) VALUES ($1, $2, $3) RETURNING *',
      [username, passwordHash, displayName]
    );
    return rows[0]!;
  },

  async updatePassword(id: number, passwordHash: string): Promise<void> {
    // 改密码同时 +1 token_version，使所有旧 JWT 立即失效
    await pool.query('UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2', [passwordHash, id]);
  },

  async updateProfile(id: number, displayName: string): Promise<void> {
    await pool.query('UPDATE users SET display_name = $1 WHERE id = $2', [displayName, id]);
  },
};
