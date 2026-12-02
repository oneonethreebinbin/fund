import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/errors.js';

/**
 * 把校验结果覆盖写回请求对象。
 *
 * 关键：Express 5 的 req.query 是**每次访问都重新解析并返回新对象**的 getter
 * （同一个请求里连续读两次 req.query 拿到的不是同一个引用），
 * 所以 `Object.assign(req.query, parsed)` 只会改到那个临时对象上，
 * z.coerce / z.default 的结果会被静默丢弃，handler 里仍是原始字符串。
 * 这里在请求实例上定义自有数据属性，遮蔽原型上的 getter，保证后续读取到的是解析结果。
 */
function override<T>(req: Request, key: 'query' | 'params', value: T): void {
  Object.defineProperty(req, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** 边界校验中间件：按 body/query/params 的 zod schema 校验，失败返回 400 */
export function validate(schemas: { body?: z.ZodTypeAny; query?: z.ZodTypeAny; params?: z.ZodTypeAny }) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.body) req.body = schemas.body.parse(req.body);
      if (schemas.params) override(req, 'params', schemas.params.parse(req.params));
      if (schemas.query) override(req, 'query', schemas.query.parse(req.query));
      next();
    } catch (err) {
      if (err instanceof z.ZodError) {
        next(new ValidationError(err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))));
      } else {
        next(err);
      }
    }
  };
}
