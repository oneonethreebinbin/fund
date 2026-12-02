import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { z } from 'zod';
import { validate } from '../src/middleware/validate.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * 回归测试：Express 5 的 req.query 是每次访问重新解析的 getter，
 * 曾经的 Object.assign(req.query, parsed) 会让 z.coerce / z.default 静默失效。
 * 这里锁住「校验后的 query 能被 handler 读到」这一契约。
 */
describe('validate 中间件', () => {
  const app = express();
  app.use(express.json());

  app.get(
    '/query',
    validate({
      query: z
        .object({
          page: z.coerce.number().int().positive().default(3),
          pageSize: z.coerce.number().int().positive().default(20),
        })
        .passthrough(),
    }),
    (req, res) => {
      const { page, pageSize } = req.query as unknown as { page: number; pageSize: number };
      res.json({ page, pageSize, types: [typeof page, typeof pageSize] });
    }
  );

  app.get(
    '/params/:id',
    validate({ params: z.object({ id: z.coerce.number().int().positive() }) }),
    (req, res) => {
      res.json({ id: req.params.id, type: typeof req.params.id });
    }
  );

  app.get('/boom', validate({ query: z.object({ n: z.coerce.number().int() }) }), (_req, res) => {
    res.json({ ok: true });
  });

  app.use(errorHandler);

  let server: ReturnType<typeof app.listen>;
  let base = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('query 的 coerce 结果能被 handler 读到（数字而非字符串）', async () => {
    const res = await fetch(`${base}/query?page=2&pageSize=50`);
    expect(await res.json()).toEqual({ page: 2, pageSize: 50, types: ['number', 'number'] });
  });

  it('query 的 default 在缺省时生效', async () => {
    const res = await fetch(`${base}/query`);
    expect(await res.json()).toEqual({ page: 3, pageSize: 20, types: ['number', 'number'] });
  });

  it('params 的 coerce 结果能被 handler 读到', async () => {
    const res = await fetch(`${base}/params/7`);
    expect(await res.json()).toEqual({ id: 7, type: 'number' });
  });

  it('校验失败返回 400 VALIDATION_ERROR', async () => {
    const res = await fetch(`${base}/boom?n=abc`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('VALIDATION_ERROR');
  });
});
