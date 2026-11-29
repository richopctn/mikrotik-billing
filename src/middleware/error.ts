import type { NextFunction, Request, Response } from 'express';
import { HttpError, httpError } from '../lib/http-error';
import { logger } from '../lib/logger';

/** Semua error API memakai bentuk yang sama: success + error + message. */
function sendError(res: Response, status: number, message: string, details?: unknown): void {
  res.status(status).json({
    success: false,
    error: message,
    message,
    ...(details ? { details } : {}),
  });
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(httpError.notFound(`Endpoint ${req.method} ${req.path} tidak ditemukan`));
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof HttpError) {
    sendError(res, error.status, error.message, error.details);
    return;
  }

  if (error instanceof SyntaxError && 'body' in error) {
    sendError(res, 400, 'Body JSON tidak valid');
    return;
  }

  const code = (error as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE') {
    sendError(res, 400, 'Ukuran bukti bayar maksimal 2 MB');
    return;
  }
  if (typeof code === 'string' && code.startsWith('LIMIT_')) {
    sendError(res, 400, 'File bukti bayar tidak valid');
    return;
  }

  logger.error('Unhandled error:', error instanceof Error ? error.stack : String(error));
  sendError(res, 500, 'Terjadi kesalahan pada server');
}
