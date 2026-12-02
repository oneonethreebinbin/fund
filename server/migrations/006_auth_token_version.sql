-- 006_auth_token_version.sql —— JWT 撤销机制。
-- users.token_version 随改密码 +1；JWT 中带 ver，requireAuth 比对版本，
-- 使改密码后所有旧 token 立即失效。
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
