import net from 'node:net';
import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import { credentialsFromRouter, rosWrite, withRouterApi } from '../mikrotik/client';
import type { RosResponse } from '../types/ros';
import { logAudit } from './audit.service';
import { getRouter } from './router.service';

export interface ImportCandidate {
  queueId: string;
  queueName: string;
  ipAddress: string;
  maxLimit: string;
  planName: string;
  suggestedCode: string;
  status: 'ACTIVE' | 'SUSPENDED';
  disabled: boolean;
  selected: boolean;
  duplicate: boolean;
  reason?: string;
  addressListId: string | null;
  expiredListId: string | null;
}

export interface ImportSkip {
  queueName: string;
  reason: string;
}

export interface ImportPreview {
  routerId: number;
  routerName: string;
  candidates: ImportCandidate[];
  skipped: ImportSkip[];
  summary: {
    totalQueues: number;
    importable: number;
    enabled: number;
    disabled: number;
    duplicate: number;
  };
}

export interface ImportResult {
  routerId: number;
  imported: number;
  plansCreated: number;
  skipped: Array<{ queueName: string; reason: string }>;
  customers: Array<{ id: number; code: string; name: string; ipAddress: string; status: string }>;
}

const IMPORT_PLAN_PRICE = 0;
const IMPORT_PLAN_DAYS = 30;

/** RouterOS mengembalikan target "/32" atau hanya alamat IP. */
function hostAddress(target: string): string | null {
  const match = target.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/);
  if (!match) return null;
  if (match[2] !== undefined && match[2] !== '32') return null;
  return net.isIP(match[1]) === 4 ? match[1] : null;
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
}

function nextCode(base: string, used: Set<string>): string {
  const safeBase = base || 'pelanggan';
  let code = safeBase;
  let suffix = 2;
  while (used.has(code)) {
    const tail = `-${suffix++}`;
    code = `${safeBase.slice(0, 50 - tail.length)}${tail}`;
  }
  used.add(code);
  return code;
}

function formatRatePart(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return value;
  const units: Array<[number, string]> = [
    [1_000_000_000, 'G'],
    [1_000_000, 'M'],
    [1_000, 'K'],
  ];
  for (const [divisor, label] of units) {
    if (amount >= divisor && amount % divisor === 0) return `${amount / divisor}${label}`;
  }
  return String(amount);
}

export function formatRate(limit: string): string {
  const [rx, tx] = limit.split('/');
  if (!tx) return limit;
  return `${formatRatePart(rx)}/${formatRatePart(tx)}`;
}

function readableName(limit: string): string {
  return limit === '0/0' ? 'Import Tanpa Limit' : `Import ${formatRate(limit)}`;
}

function isManagedQueue(row: RosResponse, prefix: string): boolean {
  const name = row.name ?? '';
  const comment = row.comment ?? '';
  return name.startsWith(prefix) || comment.startsWith('billing:');
}

/** Nama yang jelas-jelas bukan pelanggan tetap ditampilkan, tapi tidak dicentang. */
function looksLikeInfrastructure(name: string): boolean {
  return /(^--$|server|bridge|uplink|up[ -]?link|microtik|router|tester|^test\b|^home\b)/i.test(
    name.trim(),
  );
}

async function readRouterQueues(
  routerId: number,
): Promise<{ queues: RosResponse[]; addressLists: RosResponse[] }> {
  const router = await getRouter(routerId);
  return withRouterApi(credentialsFromRouter(router), async (api) => ({
    queues: await rosWrite(api, '/queue/simple/print'),
    addressLists: await rosWrite(api, '/ip/firewall/address-list/print'),
  }));
}

function listId(
  rows: RosResponse[],
  list: string,
  address: string,
): string | null {
  return rows.find((row) => row.list === list && row.address === address)?.['.id'] ?? null;
}

export async function previewRouterImport(routerId: number): Promise<ImportPreview> {
  const router = await getRouter(routerId);
  const { queues, addressLists } = await readRouterQueues(routerId);

  const existing = await prisma.customer.findMany({
    where: { routerId },
    select: { code: true, ipAddress: true },
  });
  const usedCodes = new Set(existing.map((item) => item.code));
  const usedIps = new Set(existing.map((item) => item.ipAddress));

  const candidates: ImportCandidate[] = [];
  const skipped: ImportSkip[] = [];

  for (const row of queues) {
    const queueName = row.name ?? '';
    const target = row.target ?? '';
    const queueId = row['.id'];

    if (!queueId) {
      skipped.push({ queueName, reason: 'Queue tanpa ID' });
      continue;
    }
    if (isManagedQueue(row, router.queuePrefix)) {
      skipped.push({ queueName, reason: 'Sudah dikelola billing' });
      continue;
    }

    const ipAddress = hostAddress(target);
    if (!ipAddress) {
      skipped.push({ queueName, reason: `Target bukan IP host (/32): ${target || '-'}` });
      continue;
    }

    const disabled = row.disabled === 'true' || row.disabled === 'yes';
    const maxLimit = row['max-limit'] || '0/0';
    const duplicate = usedIps.has(ipAddress);
    const reason = duplicate
      ? 'IP sudah ada di billing'
      : disabled
        ? 'Queue nonaktif di router'
        : maxLimit === '0/0'
          ? 'Tanpa limit bandwidth'
          : looksLikeInfrastructure(queueName)
            ? 'Nama tampak seperti perangkat/server'
            : undefined;

    candidates.push({
      queueId,
      queueName,
      ipAddress,
      maxLimit,
      planName: readableName(maxLimit),
      suggestedCode: nextCode(slugify(queueName), usedCodes),
      status: disabled ? 'SUSPENDED' : 'ACTIVE',
      disabled,
      selected: !reason,
      duplicate,
      reason,
      addressListId: listId(addressLists, router.activeList, ipAddress),
      expiredListId: listId(addressLists, router.expiredList, ipAddress),
    });
  }

  return {
    routerId,
    routerName: router.name,
    candidates,
    skipped,
    summary: {
      totalQueues: queues.length,
      importable: candidates.length,
      enabled: candidates.filter((item) => !item.disabled).length,
      disabled: candidates.filter((item) => item.disabled).length,
      duplicate: candidates.filter((item) => item.duplicate).length,
    },
  };
}

async function ensurePlan(
  routerId: number,
  maxLimit: string,
  cache: Map<string, number>,
): Promise<{ id: number; created: boolean }> {
  const cached = cache.get(maxLimit);
  if (cached) return { id: cached, created: false };

  const name = readableName(maxLimit);
  const existing = await prisma.plan.findFirst({
    where: { routerId, name, maxLimit },
    select: { id: true },
  });
  if (existing) {
    cache.set(maxLimit, existing.id);
    return { id: existing.id, created: false };
  }

  const plan = await prisma.plan.create({
    data: {
      name,
      price: IMPORT_PLAN_PRICE,
      durationDays: IMPORT_PLAN_DAYS,
      maxLimit,
      description: 'Paket otomatis dari import queue MikroTik',
      isActive: true,
      routerId,
    },
  });
  cache.set(maxLimit, plan.id);
  return { id: plan.id, created: true };
}

export async function importRouterCustomers(
  routerId: number,
  queueIds: string[],
  actor = 'admin',
): Promise<ImportResult> {
  await getRouter(routerId);
  if (!queueIds.length) throw httpError.badRequest('Pilih minimal satu pelanggan untuk diimpor');

  const preview = await previewRouterImport(routerId);
  const byId = new Map(preview.candidates.map((item) => [item.queueId, item]));
  const planCache = new Map<string, number>();
  const skipped: ImportResult['skipped'] = [];
  const customers: ImportResult['customers'] = [];
  let plansCreated = 0;

  for (const queueId of queueIds) {
    const candidate = byId.get(queueId);
    if (!candidate) {
      skipped.push({ queueName: queueId, reason: 'Queue tidak ditemukan saat import' });
      continue;
    }
    if (candidate.duplicate) {
      skipped.push({ queueName: candidate.queueName, reason: 'IP sudah ada di billing' });
      continue;
    }

    const duplicateIp = await prisma.customer.findFirst({
      where: { routerId, ipAddress: candidate.ipAddress },
      select: { id: true },
    });
    if (duplicateIp) {
      skipped.push({ queueName: candidate.queueName, reason: 'IP sudah ada di billing' });
      continue;
    }

    let code = candidate.suggestedCode;
    let suffix = 2;
    while (await prisma.customer.findUnique({ where: { code }, select: { id: true } })) {
      const tail = `-${suffix++}`;
      code = `${candidate.suggestedCode.slice(0, 50 - tail.length)}${tail}`;
    }

    let planId: number | null = null;
    if (candidate.maxLimit !== '0/0') {
      const plan = await ensurePlan(routerId, candidate.maxLimit, planCache);
      planId = plan.id;
      if (plan.created) plansCreated += 1;
    }

    const customer = await prisma.customer.create({
      data: {
        code,
        name: candidate.queueName,
        ipAddress: candidate.ipAddress,
        routerId,
        planId,
        status: candidate.status,
        activeUntil: null,
        queueId: candidate.queueId,
        queueName: candidate.queueName,
        addressListId: candidate.addressListId,
        expiredListId: candidate.expiredListId,
        notes: `Diimpor dari queue MikroTik "${candidate.queueName}"`,
      },
      select: { id: true, code: true, name: true, ipAddress: true, status: true },
    });
    customers.push(customer);
  }

  await logAudit({
    action: 'IMPORT_ROUTER_CUSTOMERS',
    entity: 'Router',
    entityId: routerId,
    actor,
    detail: `${customers.length} pelanggan diimpor dari ${preview.routerName}`,
  });

  return { routerId, imported: customers.length, plansCreated, skipped, customers };
}
