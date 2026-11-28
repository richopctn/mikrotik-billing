import http from 'node:http';
import { env } from '../config/env';
import { DEFAULT_ISOLATION_URL } from '../lib/isolation';
import { logger } from '../lib/logger';

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/**
 * Server kecil yang dipakai NAT redirect RouterOS untuk mengalihkan request
 * HTTP pelanggan terisolir ke halaman isolir. Tidak melayani API billing.
 */
export function startIsolirRedirectServer(): http.Server | undefined {
  if (!env.ISOLATION_REDIRECT_ADDRESS) {
    logger.warn('Auto-redirect isolir nonaktif: ISOLATION_REDIRECT_ADDRESS kosong');
    return undefined;
  }

  const target = env.ISOLATION_URL || DEFAULT_ISOLATION_URL;
  const page =
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="refresh" content="0;url=${escapeHtml(target)}">` +
    `<title>Layanan Terisolir</title></head><body>` +
    `Layanan internet Anda terisolir. ` +
    `<a href="${escapeHtml(target)}">Buka halaman pembayaran</a>.` +
    `</body></html>`;

  const server = http.createServer((req, res) => {
    // Dipakai RouterOS Hotspot sebagai login.html yang disalin ke router.
    // Tidak boleh 302 di sini karena file akan disimpan dan disajikan router.
    if (req.url?.split('?')[0] === '/hotspot-login.html') {
      res.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/html; charset=utf-8',
      });
      res.end(page);
      return;
    }

    res.writeHead(302, {
      Location: target,
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
    });
    res.end(page);
  });

  server.listen(env.ISOLATION_REDIRECT_PORT, '0.0.0.0', () => {
    logger.info(
      `Redirect isolir aktif di http://0.0.0.0:${env.ISOLATION_REDIRECT_PORT} -> ${target}`,
    );
  });

  server.on('error', (error) => {
    logger.error('Gagal menjalankan server redirect isolir', {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  return server;
}
