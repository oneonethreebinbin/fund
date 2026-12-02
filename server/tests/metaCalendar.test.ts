import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { metaRouter } from '../src/modules/meta/controller.js';

/**
 * 交易日历接口的契约测试：前端启动时依赖它拿节假日（前端不再自带一份副本），
 * 所以返回结构一旦变化，前端「下一交易日确认」的提示就会静默退化成只跳周末。
 */
describe('GET /api/meta/trading-calendar', () => {
  const app = express();
  app.use('/api/meta', metaRouter);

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

  it('返回节假日列表、覆盖年份与过期标记', async () => {
    const res = await fetch(`${base}/api/meta/trading-calendar`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { holidays: string[]; coveredYears: string[]; stale: boolean };

    expect(Array.isArray(body.holidays)).toBe(true);
    expect(body.holidays.length).toBeGreaterThan(20);
    expect(body.holidays).toContain('2026-02-16'); // 2026 春节
    expect(body.holidays).toContain('2025-10-01'); // 2025 国庆
    expect([...body.holidays].sort()).toEqual(body.holidays); // 已排序，便于前端直接建 Set
    expect(body.coveredYears).toEqual(['2025', '2026']);
    expect(typeof body.stale).toBe('boolean');
  });

  it('节假日都带年份前缀（YYYY-MM-DD），前端可直接与 nav_date 比较', async () => {
    const res = await fetch(`${base}/api/meta/trading-calendar`);
    const body = (await res.json()) as { holidays: string[] };
    for (const h of body.holidays) expect(h).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
