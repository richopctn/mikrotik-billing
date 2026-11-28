import { env } from '../config/env';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { getLiveTraffic } from './traffic.service';

export interface TrafficHistoryPoint {
  at: string;
  rxBps: number;
  txBps: number;
  activeCustomers: number;
  routers: Array<{ id: number; name: string; rxBps: number; txBps: number }>;
}

export async function recordTrafficSample(): Promise<void> {
  const traffic = await getLiveTraffic();
  const routers = traffic.routers.map((router) => ({
    id: router.id,
    name: router.name,
    rxBps: router.totals.rxBps,
    txBps: router.totals.txBps,
  }));

  await prisma.trafficSample.create({
    data: {
      at: new Date(traffic.generatedAt),
      rxBps: Math.round(traffic.summary.rxBps),
      txBps: Math.round(traffic.summary.txBps),
      activeCustomers: traffic.summary.activeCustomers,
      totalCustomers: traffic.summary.totalCustomers,
      onlineRouters: traffic.summary.onlineRouters,
      routers: JSON.stringify(routers),
    },
  });

  const cutoff = new Date(
    Date.now() - env.TRAFFIC_SAMPLE_RETENTION_DAYS * 24 * 60 * 60_000,
  );
  await prisma.trafficSample.deleteMany({ where: { at: { lt: cutoff } } });
}

export async function getTrafficHistory(minutes = 60): Promise<TrafficHistoryPoint[]> {
  const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 24 * 60) : 60;
  const since = new Date(Date.now() - safeMinutes * 60_000);
  const rows = await prisma.trafficSample.findMany({
    where: { at: { gte: since } },
    orderBy: { at: 'asc' },
  });

  return rows.map((row) => {
    let routers: TrafficHistoryPoint['routers'] = [];
    try {
      const parsed: unknown = row.routers ? JSON.parse(row.routers) : [];
      if (Array.isArray(parsed)) {
        routers = parsed.filter(
          (item): item is TrafficHistoryPoint['routers'][number] =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { id?: unknown }).id === 'number' &&
            typeof (item as { name?: unknown }).name === 'string',
        );
      }
    } catch {
      routers = [];
    }

    return {
      at: row.at.toISOString(),
      rxBps: row.rxBps,
      txBps: row.txBps,
      activeCustomers: row.activeCustomers,
      routers,
    };
  });
}

let timer: NodeJS.Timeout | undefined;

export function startTrafficHistoryJob(): void {
  if (timer) return;
  timer = setInterval(() => {
    recordTrafficSample()
      .catch((error) =>
        logger.warn('Gagal menyimpan sampel traffic', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  }, env.TRAFFIC_SAMPLE_INTERVAL_MS);
  timer.unref?.();
  logger.info(`Riwayat traffic aktif (tiap ${env.TRAFFIC_SAMPLE_INTERVAL_MS} ms)`);
}
