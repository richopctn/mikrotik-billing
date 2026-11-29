import type { RequestHandler } from 'express';
import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import { verifyToken } from '../services/auth.service';

export const requireAuth: RequestHandler = (req, _res, next) => {
  void (async () => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw httpError.unauthorized();
    }

    const tokenAdmin = verifyToken(header.slice(7).trim());
    // Token tidak cukup: akun bisa dihapus, peran diubah, atau password di-reset.
    const admin = await prisma.admin.findUnique({
      where: { id: tokenAdmin.id },
      select: { id: true, username: true, role: true, updatedAt: true },
    });
    if (!admin || admin.updatedAt.toISOString() !== tokenAdmin.sessionVersion) {
      throw httpError.unauthorized('Sesi tidak berlaku, silakan masuk lagi');
    }

    req.admin = {
      id: admin.id,
      username: admin.username,
      role: admin.role,
      sessionVersion: admin.updatedAt.toISOString(),
    };
    next();
  })().catch(next);
};

/** Untuk aksi sensitif: hanya role admin yang boleh mengelola akun/restore data. */
export const requireAdminRole: RequestHandler = (req, _res, next) => {
  if (req.admin?.role !== 'admin') {
    return next(httpError.forbidden('Akses hanya untuk administrator'));
  }
  next();
};
