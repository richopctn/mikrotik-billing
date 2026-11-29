import net from 'node:net';
import { Prisma, type Customer, type Plan, type RouterDevice } from '@prisma/client';
import { computePeriod } from '../lib/billing';
import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import {
  syncCustomer,
  type ProvisionAction,
} from '../mikrotik/provisioner';
import { logAudit } from './audit.service';
import { getOltConnection, getOltConnectionMap, getOltConnectionStats } from './olt.service';
import { buildProvisionTarget } from './provision-target';

type CustomerWithRelations = Customer & { plan: Plan | null; router: RouterDevice };

export interface CustomerInput {
  code: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  ipAddress: string;
  macAddress?: string | null;
  routerId: number;
  planId?: number | null;
  status?: string;
  activeUntil?: Date | null;
  notes?: string | null;
}

export interface ListCustomerParams {
  search?: string;
  status?: string;
  /** Filter status koneksi hasil pembacaan OLT, bukan status tagihan. */
  connection?: 'DOWN';
  routerId?: number;
  planId?: number;
  page?: number;
  limit?: number;
}

export type CustomerConnectionView = {
  state: 'UP' | 'DOWN' | 'UNKNOWN';
  label: string;
  source?: string;
  onuId?: string;
  onuName?: string;
  rxDbm?: number | null;
  detectedAt?: string;
};

/** Status koneksi turunan OLT. Tidak mengubah status tagihan/queue di RouterOS. */
export function customerConnectionView(id: number): CustomerConnectionView {
  const info = getOltConnection(id);
  if (!info) return { state: 'UNKNOWN', label: 'Tidak terhubung OLT' };
  return {
    state: info.online ? 'UP' : 'DOWN',
    label: info.online ? 'ONLINE' : 'DOWN',
    source: info.sourceName,
    onuId: info.onuId,
    onuName: info.onuName,
    rxDbm: info.rxDbm,
    detectedAt: info.detectedAt,
  };
}

async function findDetailed(id: number): Promise<CustomerWithRelations> {
  const customer = await prisma.customer.findUnique({
    where: { id },
    include: { plan: true, router: true },
  });
  if (!customer) throw httpError.notFound('Pelanggan tidak ditemukan');
  return customer;
}

function idsForAction(
  action: ProvisionAction,
  result: { addressListId?: string; expiredListId?: string; queueId?: string },
) {
  if (action === 'activate') {
    return {
      addressListId: result.addressListId ?? null,
      expiredListId: null,
      queueId: result.queueId ?? null,
    };
  }
  if (action === 'suspend') {
    return {
      addressListId: null,
      expiredListId: result.expiredListId ?? null,
      queueId: result.queueId ?? null,
    };
  }
  return { addressListId: null, expiredListId: null, queueId: null };
}

/** Terapkan status pelanggan ke RouterOS dan simpan .id hasil sinkronisasi. */
export async function provisionCustomer(
  id: number,
  action: ProvisionAction,
  actor = 'system',
): Promise<void> {
  const customer = await findDetailed(id);

  try {
    const result = await syncCustomer(
      customer.router,
      buildProvisionTarget(customer, customer.plan, customer.router),
      action,
      customer,
    );

    await prisma.customer.update({
      where: { id },
      data: {
        ...idsForAction(action, result),
        lastSyncAt: new Date(),
        lastSyncError: null,
      },
    });

    await logAudit({
      action: `SYNC_${action.toUpperCase()}`,
      entity: 'Customer',
      entityId: id,
      customerId: id,
      actor,
      detail: `Sinkron ${customer.code} (${customer.ipAddress}) ke ${customer.router.name}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.customer.update({
      where: { id },
      data: { lastSyncAt: new Date(), lastSyncError: message.slice(0, 500) },
    });
    throw httpError.badRequest(`Gagal sinkron ke MikroTik: ${message}`);
  }
}

export async function listCustomers(params: ListCustomerParams = {}) {
  const page = Math.max(params.page ?? 1, 1);
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
  const where: Prisma.CustomerWhereInput = {};

  if (params.search) {
    where.OR = [
      { code: { contains: params.search } },
      { name: { contains: params.search } },
      { ipAddress: { contains: params.search } },
      { phone: { contains: params.search } },
    ];
  }
  if (params.status) where.status = params.status;
  if (params.connection === 'DOWN') {
    const downIds = [...getOltConnectionMap().entries()]
      .filter(([, info]) => !info.online)
      .map(([customerId]) => customerId);
    where.id = { in: downIds };
  }
  if (params.routerId) where.routerId = params.routerId;
  if (params.planId) where.planId = params.planId;

  const [data, total] = await prisma.$transaction([
    prisma.customer.findMany({
      where,
      include: {
        plan: { select: { id: true, name: true, price: true, durationDays: true, maxLimit: true } },
        router: { select: { id: true, name: true, status: true } },
      },
      orderBy: { id: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.customer.count({ where }),
  ]);

  return {
    data: data.map((row) => ({ ...row, connection: customerConnectionView(row.id) })),
    total,
    page,
    limit,
  };
}

export async function getCustomerStats() {
  const grouped = await prisma.customer.groupBy({
    by: ['status'],
    _count: { _all: true },
  });
  const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
  const count = (status: string) => counts.get(status) ?? 0;

  return {
    total: grouped.reduce((sum, row) => sum + row._count._all, 0),
    ACTIVE: count('ACTIVE'),
    PENDING: count('PENDING'),
    SUSPENDED: count('SUSPENDED'),
    EXPIRED: count('EXPIRED'),
    DOWN: getOltConnectionStats().down,
  };
}

export async function getCustomer(id: number) {
  const customer = await findDetailed(id);
  return { ...customer, connection: customerConnectionView(id) };
}

export async function createCustomer(input: CustomerInput, actor = 'admin') {
  if (!net.isIP(input.ipAddress)) throw httpError.badRequest('Alamat IP tidak valid');

  const existingCode = await prisma.customer.findUnique({ where: { code: input.code } });
  if (existingCode) throw httpError.conflict('Kode pelanggan sudah dipakai');

  const duplicateIp = await prisma.customer.findFirst({
    where: { routerId: input.routerId, ipAddress: input.ipAddress },
  });
  if (duplicateIp) throw httpError.conflict('IP sudah dipakai pelanggan lain di router ini');

  const router = await prisma.routerDevice.findUnique({ where: { id: input.routerId } });
  if (!router) throw httpError.badRequest('Router tidak ditemukan');

  const plan = input.planId
    ? await prisma.plan.findUnique({ where: { id: input.planId } })
    : null;
  if (input.planId && !plan) throw httpError.badRequest('Paket tidak ditemukan');

  const now = new Date();
  const status = input.status ?? 'PENDING';
  const activeUntil =
    input.activeUntil ??
    (status === 'ACTIVE' && plan ? addDaysFromPlan(plan.durationDays, now) : null);

  const customer = await prisma.customer.create({
    data: {
      code: input.code,
      name: input.name,
      phone: input.phone ?? null,
      email: input.email ?? null,
      ipAddress: input.ipAddress,
      macAddress: input.macAddress ?? null,
      routerId: input.routerId,
      planId: input.planId ?? null,
      status,
      activeUntil,
      notes: input.notes ?? null,
    },
  });

  await logAudit({
    action: 'CREATE_CUSTOMER',
    entity: 'Customer',
    entityId: customer.id,
    customerId: customer.id,
    actor,
    detail: `${customer.code} - ${customer.name} (${customer.ipAddress})`,
  });

  if (status !== 'PENDING') {
    await provisionCustomer(customer.id, status === 'ACTIVE' ? 'activate' : 'suspend', actor);
  }

  return getCustomer(customer.id);
}

function addDaysFromPlan(days: number, now: Date): Date {
  return computePeriod(null, now, days).end;
}

export async function updateCustomer(
  id: number,
  input: Partial<CustomerInput>,
  actor = 'admin',
) {
  const current = await findDetailed(id);

  if (input.code && input.code !== current.code) {
    const other = await prisma.customer.findUnique({ where: { code: input.code } });
    if (other) throw httpError.conflict('Kode pelanggan sudah dipakai');
  }

  const nextRouterId = input.routerId ?? current.routerId;
  const nextIp = input.ipAddress ?? current.ipAddress;
  if (nextRouterId !== current.routerId || nextIp !== current.ipAddress) {
    if (!net.isIP(nextIp)) throw httpError.badRequest('Alamat IP tidak valid');
    const duplicate = await prisma.customer.findFirst({
      where: { routerId: nextRouterId, ipAddress: nextIp, id: { not: id } },
    });
    if (duplicate) throw httpError.conflict('IP sudah dipakai pelanggan lain di router ini');
  }

  if (input.routerId && input.routerId !== current.routerId) {
    const newRouter = await prisma.routerDevice.findUnique({ where: { id: input.routerId } });
    if (!newRouter) throw httpError.badRequest('Router tidak ditemukan');

    try {
      await syncCustomer(
        current.router,
        buildProvisionTarget(current, current.plan, current.router),
        'remove',
        current,
      );
    } catch (error) {
      // Tetap pindahkan data; admin bisa sinkron ulang ke router lama secara manual.
      console.error('Gagal menghapus entri lama:', error);
    }
  }

  const data: Prisma.CustomerUpdateInput = {};
  if (input.code !== undefined) data.code = input.code;
  if (input.name !== undefined) data.name = input.name;
  if (input.phone !== undefined) data.phone = input.phone;
  if (input.email !== undefined) data.email = input.email;
  if (input.ipAddress !== undefined) data.ipAddress = input.ipAddress;
  if (input.macAddress !== undefined) data.macAddress = input.macAddress;
  if (input.routerId !== undefined) data.router = { connect: { id: input.routerId } };
  if (input.planId !== undefined) {
    data.plan = input.planId ? { connect: { id: input.planId } } : { disconnect: true };
  }
  if (input.status !== undefined) data.status = input.status;
  if (input.activeUntil !== undefined) data.activeUntil = input.activeUntil;
  if (input.notes !== undefined) data.notes = input.notes;

  const updated = await prisma.customer.update({ where: { id }, data });

  await logAudit({
    action: 'UPDATE_CUSTOMER',
    entity: 'Customer',
    entityId: id,
    customerId: id,
    actor,
    detail: JSON.stringify(input).slice(0, 500),
  });

  const final = await findDetailed(id);
  const action: ProvisionAction =
    final.status === 'ACTIVE' ? 'activate' : final.status === 'PENDING' ? 'remove' : 'suspend';

  await provisionCustomer(updated.id, action, actor);
  return getCustomer(id);
}

/** Simpan nomor WA tanpa menyentuh queue/address-list RouterOS. */
export async function updateCustomerPhone(
  id: number,
  phone: string | null,
  actor = 'admin',
) {
  const current = await prisma.customer.findUnique({ where: { id } });
  if (!current) throw httpError.notFound('Pelanggan tidak ditemukan');

  await prisma.customer.update({ where: { id }, data: { phone } });
  await logAudit({
    action: 'UPDATE_CUSTOMER',
    entity: 'Customer',
    entityId: id,
    customerId: id,
    actor,
    detail: JSON.stringify({ phone }),
  });
  return getCustomer(id);
}

export async function activateCustomer(id: number, actor = 'admin') {
  const customer = await findDetailed(id);
  if (!customer.plan) throw httpError.badRequest('Pelanggan belum memiliki paket');

  const period = computePeriod(customer.activeUntil, new Date(), customer.plan.durationDays);
  await prisma.customer.update({
    where: { id },
    data: { status: 'ACTIVE', activeUntil: period.end },
  });

  await provisionCustomer(id, 'activate', actor);
  await logAudit({
    action: 'MANUAL_ACTIVATE',
    entity: 'Customer',
    entityId: id,
    customerId: id,
    actor,
    detail: `Aktif sampai ${period.end.toISOString()}`,
  });

  return getCustomer(id);
}

export async function suspendCustomer(
  id: number,
  actor = 'system',
  finalStatus = 'SUSPENDED',
) {
  await findDetailed(id);
  await prisma.customer.update({ where: { id }, data: { status: finalStatus } });
  await provisionCustomer(id, 'suspend', actor);
  await logAudit({
    action: 'SUSPEND_CUSTOMER',
    entity: 'Customer',
    entityId: id,
    customerId: id,
    actor,
    detail: `Status diubah menjadi ${finalStatus}`,
  });
  return getCustomer(id);
}

export async function syncCustomerStatus(id: number, actor = 'admin') {
  const customer = await findDetailed(id);
  const isExpired =
    customer.status === 'ACTIVE' &&
    customer.activeUntil !== null &&
    customer.activeUntil.getTime() <= Date.now();

  if (isExpired) {
    await prisma.customer.update({ where: { id }, data: { status: 'EXPIRED' } });
    await provisionCustomer(id, 'suspend', actor);
    return getCustomer(id);
  }

  const action: ProvisionAction =
    customer.status === 'ACTIVE'
      ? 'activate'
      : customer.status === 'PENDING'
        ? 'remove'
        : 'suspend';

  await provisionCustomer(id, action, actor);
  return getCustomer(id);
}

export async function removeCustomer(id: number, actor = 'admin') {
  const customer = await findDetailed(id);

  try {
    await syncCustomer(
      customer.router,
      buildProvisionTarget(customer, customer.plan, customer.router),
      'remove',
      customer,
    );
  } catch (error) {
    console.error('Gagal menghapus entri MikroTik:', error);
  }

  // Audit ditulis sebelum row dihapus karena customerId akan di-null-kan
  // oleh FK ON DELETE SET NULL.
  await logAudit({
    action: 'DELETE_CUSTOMER',
    entity: 'Customer',
    entityId: id,
    customerId: id,
    actor,
    detail: `${customer.code} - ${customer.name}`,
  });
  await prisma.customer.delete({ where: { id } });
}
