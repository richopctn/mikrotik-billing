import { env } from '../config/env';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { suspendCustomer } from '../services/customer.service';
import { notifyAdmin } from '../services/notify.service';

let running = false;
let timer: NodeJS.Timeout | undefined;

export async function expireDueCustomers(): Promise<number> {
  if (running) return 0;
  running = true;

  try {
    const due = await prisma.customer.findMany({
      where: { status: 'ACTIVE', activeUntil: { lt: new Date() } },
      select: { id: true, code: true },
    });

    for (const customer of due) {
      try {
        await suspendCustomer(customer.id, 'scheduler', 'EXPIRED');
        logger.info(`Pelanggan jatuh tempo dinonaktifkan: ${customer.code}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error(`Gagal menonaktifkan ${customer.code}:`, { error: message });
        void notifyAdmin(`Gagal mengisolir ${customer.code}: ${message.slice(0, 200)}`);
      }
    }

    return due.length;
  } finally {
    running = false;
  }
}

export function startExpiryJob(): void {
  timer = setInterval(() => {
    void expireDueCustomers();
  }, env.EXPIRY_CHECK_INTERVAL_MS);
  timer.unref();

  void expireDueCustomers();
  logger.info(`Job jatuh tempo aktif (tiap ${env.EXPIRY_CHECK_INTERVAL_MS} ms)`);
}

export function stopExpiryJob(): void {
  if (timer) clearInterval(timer);
}
