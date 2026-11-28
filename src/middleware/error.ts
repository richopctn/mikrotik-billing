import type { NextFunction, Request, Response } from 'express';
import { HttpError, httpError } from '../lib/http-error';
import { logger } from '../lib/logger';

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
    res.status(error.status).json({
      success: false,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
    return;
  }

  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({ success: false, message: 'Body JSON tidak valid' });
    return;
  }

  const code = (error as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ success: false, message: 'Ukuran bukti bayar maksimal 2 MB' });
    return;
  }
  if (typeof code === 'string' && code.startsWith('LIMIT_')) {
    res.status(400).json({ success: false, message: 'File bukti bayar tidak valid' });
    return;
  }

  logger.error('Unhandled error:', error instanceof Error ? error.stack : String(error));
  res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server' });
}
