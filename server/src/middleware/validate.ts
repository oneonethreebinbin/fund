import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/errors.js';

/** 边界校验中间件：按 body/query/params 的 zod schema 校验，失败返回 400 */
export function validate(schemas: { body?: z.ZodTypeAny; query?: z.ZodTypeAny; params?: z.ZodTypeAny }) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.body) req.body = schemas.body.parse(req.body);
      if (schemas.params) {
        const parsed = schemas.params.parse(req.params);
        Object.assign(req.params, parsed);
      }
      if (schemas.query) {
        const parsed = schemas.query.parse(req.query);
        Object.assign(req.query, parsed);
      }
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
