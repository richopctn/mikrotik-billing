import type { RequestHandler } from 'express';
import type { ZodSchema } from 'zod';
import { httpError } from './http-error';

export function validateBody<T>(schema: ZodSchema<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(httpError.badRequest('Data tidak valid', result.error.flatten()));
    }
    req.body = result.data;
    next();
  };
}
