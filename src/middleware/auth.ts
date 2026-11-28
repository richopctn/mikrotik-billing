import type { RequestHandler } from 'express';
import { httpError } from '../lib/http-error';
import { verifyToken } from '../services/auth.service';

export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return next(httpError.unauthorized());
  }

  try {
    req.admin = verifyToken(header.slice(7).trim());
    next();
  } catch (error) {
    next(error);
  }
};

/** Untuk aksi sensitif: hanya role admin yang boleh mengelola akun/restore data. */
export const requireAdminRole: RequestHandler = (req, _res, next) => {
  if (req.admin?.role !== 'admin') {
    return next(httpError.forbidden('Akses hanya untuk administrator'));
  }
  next();
};
