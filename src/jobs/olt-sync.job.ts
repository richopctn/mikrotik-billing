import { env } from '../config/env';
import { logger } from '../lib/logger';
import { refreshOltConnectionStatus } from '../services/olt.service';

let running = false;
let timer: NodeJS.Timeout | undefined;

export async function syncOltConnectionStatus() {
  if (running) return null;
  running = true;
  try {
    return await refreshOltConnectionStatus();
  } finally {
    running = false;
  }
}

export function startOltSyncJob(): void {
  timer = setInterval(() => {
    void syncOltConnectionStatus();
  }, env.OLT_SYNC_INTERVAL_MS);
  timer.unref();

  void syncOltConnectionStatus();
  logger.info(`Job sinkron status OLT aktif (tiap ${env.OLT_SYNC_INTERVAL_MS} ms)`);
}

export function stopOltSyncJob(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
