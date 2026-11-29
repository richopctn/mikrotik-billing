import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express, { type Request } from 'express';
import helmet from 'helmet';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from './config/env';
import { notFoundHandler, errorHandler } from './middleware/error';
import apiRoutes from './routes';

/** Cloudflare mengirim IP asli di header ini; jangan percaya X-Forwarded-For dari klien. */
function clientKey(req: Request): string {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && net.isIP(cfIp)) return `cf:${ipKeyGenerator(cfIp)}`;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return `ip:${ipKeyGenerator(ip)}`;
}

fs.mkdirSync(path.resolve(env.UPLOAD_DIR), { recursive: true });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', env.TRUST_PROXY ? 1 : false);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    },
    crossOriginResourcePolicy: false,
  }),
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientKey,
  // Traffic dipolling tiap 5 detik, jadi dibatasi terpisah supaya tidak
  // menghabiskan kuota API untuk login, dashboard, dan menu lain.
  skip: (req) => req.originalUrl.startsWith('/api/traffic'),
  message: { success: false, error: 'Terlalu banyak permintaan, coba lagi nanti' },
});

const trafficLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 900,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { success: false, error: 'Terlalu banyak permintaan traffic, coba lagi nanti' },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientKey,
  skipSuccessfulRequests: true,
  message: { success: false, error: 'Terlalu banyak percobaan login, coba lagi nanti' },
});

const publicPaymentLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { success: false, error: 'Terlalu banyak pengiriman bukti bayar, coba lagi nanti' },
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.resolve(env.UPLOAD_DIR), {
  index: false,
  setHeaders(res, filePath) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (!/\.(jpe?g|png|webp)$/i.test(filePath)) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment');
    }
  },
}));
app.use('/api', apiLimiter);
app.use('/api/traffic', trafficLimiter);
app.use('/api/auth/login', loginLimiter);
app.use('/api/public/payments', publicPaymentLimiter);
app.use('/api', apiRoutes);
app.use(express.static(path.resolve(process.cwd(), 'public')));

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
