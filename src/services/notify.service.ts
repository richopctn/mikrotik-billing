import { env } from '../config/env';
import { logger } from '../lib/logger';

/** Notifikasi opsional ke Telegram. Tidak mengganggu alur utama bila gagal. */
export async function notifyAdmin(message: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: env.TELEGRAM_CHAT_ID,
            text: `[BILLING] ${message}`.slice(0, 4000),
            disable_web_page_preview: true,
          }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        logger.warn('Notifikasi Telegram ditolak', { status: response.status });
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch (error) {
    logger.warn('Gagal mengirim notifikasi Telegram', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
