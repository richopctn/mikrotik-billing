import { deltaBps, parseCounter, parseHostIp, parseQueuePair } from '../lib/traffic';
import { prisma } from '../lib/prisma';
import {
  credentialsFromRouter,
  rosWrite,
  withRouterApi,
  type RouterCredentialFields,
} from '../mikrotik/client';
import type { RosResponse } from '../types/ros';

const TOP_CUSTOMERS = 8;

interface PreviousSnapshot {
  at: number;
  interfaces: Map<string, { rx: number; tx: number }>;
}

const previousByRouter = new Map<number, PreviousSnapshot>();
let inFlight: Promise<LiveTraffic> | undefined;

export interface TrafficTotals {
  rxBps: number;
  txBps: number;
  rxBytes: number;
  txBytes: number;
}

export interface TrafficInterface extends TrafficTotals {
  name: string;
  comment: string | null;
  running: boolean;
}

export interface TrafficCustomer {
  id: number;
  code: string;
  name: string;
  ipAddress: string;
  status: string;
  planName: string | null;
  downloadBps: number;
  uploadBps: number;
  downloadBytes: number;
  uploadBytes: number;
  maxDownloadBps: number;
  maxUploadBps: number;
}

export interface TrafficRouter {
  id: number;
  name: string;
  online: boolean;
  error: string | null;
  uplink: string | null;
  interfaces: TrafficInterface[];
  totals: TrafficTotals;
  activeCustomers: number;
  totalQueues: number;
  topCustomers: TrafficCustomer[];
}

export interface LiveTraffic {
  generatedAt: string;
  summary: TrafficTotals & {
    totalCustomers: number;
    activeCustomers: number;
    totalRouters: number;
    onlineRouters: number;
  };
  routers: TrafficRouter[];
}

type CustomerLookup = Map<
  string,
  { id: number; code: string; name: string; status: string; planName: string | null }
>;

const emptyTotals = (): TrafficTotals => ({ rxBps: 0, txBps: 0, rxBytes: 0, txBytes: 0 });

/**
 * Polling dashboard dan request manual bisa bersamaan. Kita antre supaya
 * hanya satu koneksi API yang dipakai dan cache counter tidak tertimpa.
 */
export function getLiveTraffic(): Promise<LiveTraffic> {
  if (!inFlight) {
    inFlight = collectLiveTraffic().finally(() => {
      inFlight = undefined;
    });
  }
  return inFlight;
}

async function collectLiveTraffic(): Promise<LiveTraffic> {
  const [routers, customers] = await Promise.all([
    prisma.routerDevice.findMany({
      select: {
        id: true,
        name: true,
        host: true,
        port: true,
        user: true,
        passwordEncrypted: true,
        useTls: true,
        rejectUnauthorized: true,
      },
      orderBy: { id: 'asc' },
    }),
    prisma.customer.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        ipAddress: true,
        status: true,
        routerId: true,
        plan: { select: { name: true } },
      },
    }),
  ]);

  const lookup: CustomerLookup = new Map(
    customers.map((customer) => [
      `${customer.routerId}:${customer.ipAddress}`,
      {
        id: customer.id,
        code: customer.code,
        name: customer.name,
        status: customer.status,
        planName: customer.plan?.name ?? null,
      },
    ]),
  );

  const now = Date.now();
  const reports = await Promise.all(
    routers.map((router) => readRouter(router, lookup, now)),
  );

  const totals = emptyTotals();
  for (const report of reports) {
    totals.rxBps += report.totals.rxBps;
    totals.txBps += report.totals.txBps;
    totals.rxBytes += report.totals.rxBytes;
    totals.txBytes += report.totals.txBytes;
  }

  return {
    generatedAt: new Date(now).toISOString(),
    summary: {
      ...totals,
      totalCustomers: customers.length,
      activeCustomers: reports.reduce((sum, router) => sum + router.activeCustomers, 0),
      totalRouters: routers.length,
      onlineRouters: reports.filter((router) => router.online).length,
    },
    routers: reports,
  };
}

async function readRouter(
  router: RouterCredentialFields & { id: number; name: string },
  customers: CustomerLookup,
  now: number,
): Promise<TrafficRouter> {
  try {
    return await withRouterApi(credentialsFromRouter(router), async (api) => {
      const interfaceRows = await rosWrite(api, '/interface/print');
      const queueRows = await rosWrite(api, '/queue/simple/print');

      const previous = previousByRouter.get(router.id);
      const seconds = previous ? Math.max((now - previous.at) / 1000, 0.25) : 0;
      const interfaces = interfaceRows.map((row) =>
        buildInterface(row, previous, seconds),
      );

      previousByRouter.set(router.id, {
        at: now,
        interfaces: new Map(
          interfaces.map((item) => [
            item.name,
            { rx: item.rxBytes, tx: item.txBytes },
          ]),
        ),
      });

      const uplink = chooseUplink(interfaces);
      const queueSummary = summarizeQueues(queueRows, router.id, customers);

      return {
        id: router.id,
        name: router.name,
        online: true,
        error: null,
        uplink: uplink?.name ?? null,
        interfaces,
        totals: uplink
          ? {
              rxBps: uplink.rxBps,
              txBps: uplink.txBps,
              rxBytes: uplink.rxBytes,
              txBytes: uplink.txBytes,
            }
          : emptyTotals(),
        ...queueSummary,
      };
    });
  } catch (error) {
    previousByRouter.delete(router.id);
    return {
      id: router.id,
      name: router.name,
      online: false,
      error: error instanceof Error ? error.message : String(error),
      uplink: null,
      interfaces: [],
      totals: emptyTotals(),
      activeCustomers: 0,
      totalQueues: 0,
      topCustomers: [],
    };
  }
}

function buildInterface(
  row: RosResponse,
  previous: PreviousSnapshot | undefined,
  seconds: number,
): TrafficInterface {
  const name = String(row.name ?? 'unknown');
  const rxBytes = parseCounter(row['rx-byte']);
  const txBytes = parseCounter(row['tx-byte']);
  const before = previous?.interfaces.get(name);

  return {
    name,
    comment: row.comment ? String(row.comment) : null,
    running: row.running === 'true',
    rxBytes,
    txBytes,
    rxBps: deltaBps(rxBytes, before?.rx, seconds),
    txBps: deltaBps(txBytes, before?.tx, seconds),
  };
}

function chooseUplink(interfaces: TrafficInterface[]): TrafficInterface | undefined {
  const running = interfaces.filter((item) => item.running);
  return (
    running.find((item) => /isp|wan|up[\s-]?link/i.test(`${item.comment ?? ''} ${item.name}`)) ??
    running.find((item) => item.name === 'ether1') ??
    running[0] ??
    interfaces[0]
  );
}

function summarizeQueues(
  rows: RosResponse[],
  routerId: number,
  customers: CustomerLookup,
): Pick<TrafficRouter, 'activeCustomers' | 'totalQueues' | 'topCustomers'> {
  const matched: TrafficCustomer[] = [];

  for (const row of rows) {
    if (row.disabled === 'true' || row.invalid === 'true') continue;
    const ipAddress = parseHostIp(String(row.target ?? ''));
    if (!ipAddress) continue;

    const customer = customers.get(`${routerId}:${ipAddress}`);
    if (!customer) continue;

    const rate = parseQueuePair(String(row.rate ?? '0/0'));
    const bytes = parseQueuePair(String(row.bytes ?? '0/0'));
    const limit = parseQueuePair(String(row['max-limit'] ?? '0/0'));

    matched.push({
      ...customer,
      ipAddress,
      downloadBps: rate.download,
      uploadBps: rate.upload,
      downloadBytes: bytes.download,
      uploadBytes: bytes.upload,
      maxDownloadBps: limit.download,
      maxUploadBps: limit.upload,
    });
  }

  const totalRate = (item: TrafficCustomer) => item.downloadBps + item.uploadBps;
  matched.sort((a, b) => totalRate(b) - totalRate(a));

  return {
    activeCustomers: matched.filter((item) => totalRate(item) > 0).length,
    totalQueues: rows.length,
    topCustomers: matched.slice(0, TOP_CUSTOMERS),
  };
}
