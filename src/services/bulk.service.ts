import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import {
  credentialsFromRouter,
  withRouterApi,
  withRouterLock,
} from '../mikrotik/client';
import { ensureIsolationRules } from '../mikrotik/isolation';
import { apply, type ProvisionAction, type ProvisionResult } from '../mikrotik/provisioner';
import { logAudit } from './audit.service';
import {
  activateCustomer,
  removeCustomer,
  suspendCustomer,
} from './customer.service';
import { buildProvisionTarget } from './provision-target';

export type BulkAction = 'activate' | 'suspend' | 'sync' | 'delete';

export interface BulkItemResult {
  id: number;
  ok: boolean;
  error?: string;
}

export interface BulkResult {
  total: number;
  succeeded: number;
  failed: number;
  results: BulkItemResult[];
}

function actionForSync(customer: {
  status: string;
  activeUntil: Date | null;
}): ProvisionAction {
  if (
    customer.status === 'ACTIVE' &&
    customer.activeUntil !== null &&
    customer.activeUntil.getTime() <= Date.now()
  ) {
    return 'suspend';
  }
  if (customer.status === 'ACTIVE') return 'activate';
  if (customer.status === 'PENDING') return 'remove';
  return 'suspend';
}

function idsForAction(
  action: ProvisionAction,
  result: ProvisionResult,
): { addressListId: string | null; expiredListId: string | null; queueId: string | null } {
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

/**
 * Sinkron banyak pelanggan memakai satu koneksi API per router.
 * Ini jauh lebih cepat daripada memanggil /sync satu per satu.
 */
export async function bulkSyncCustomers(ids: number[], actor: string): Promise<BulkResult> {
  const customers = await prisma.customer.findMany({
    where: { id: { in: ids } },
    include: { plan: true, router: true },
    orderBy: { id: 'asc' },
  });
  const byId = new Map(customers.map((customer) => [customer.id, customer]));
  const results: BulkItemResult[] = [];
  const groups = new Map<number, typeof customers>();
  for (const customer of customers) {
    const group = groups.get(customer.routerId) ?? [];
    group.push(customer);
    groups.set(customer.routerId, group);
  }

  for (const [routerId, group] of groups) {
    const router = group[0].router;
    try {
      await withRouterLock(routerId, () =>
        withRouterApi(credentialsFromRouter(router), async (api) => {
          // Pasang rule isolir sekali, bukan tiap pelanggan.
          if (group.some((customer) => actionForSync(customer) === 'suspend')) {
            await ensureIsolationRules(api, router.expiredList);
          }

          for (const customer of group) {
            const action = actionForSync(customer);
            try {
              const result = await apply(
                api,
                buildProvisionTarget(customer, customer.plan, router),
                action,
                {
                  addressListId: customer.addressListId,
                  expiredListId: customer.expiredListId,
                  queueId: customer.queueId,
                },
                { ensureIsolation: false },
              );

              await prisma.customer.update({
                where: { id: customer.id },
                data: {
                  ...idsForAction(action, result),
                  status:
                    action === 'suspend' &&
                    customer.activeUntil &&
                    customer.activeUntil.getTime() <= Date.now()
                      ? 'EXPIRED'
                      : customer.status,
                  lastSyncAt: new Date(),
                  lastSyncError: null,
                },
              });
              await logAudit({
                action: `BULK_SYNC_${action.toUpperCase()}`,
                entity: 'Customer',
                entityId: customer.id,
                customerId: customer.id,
                actor,
                detail: `Sinkron massal ${customer.code} ke ${router.name}`,
              });
              results.push({ id: customer.id, ok: true });
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              await prisma.customer.update({
                where: { id: customer.id },
                data: { lastSyncAt: new Date(), lastSyncError: message.slice(0, 500) },
              });
              results.push({ id: customer.id, ok: false, error: message });
            }
          }
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const customer of group) {
        if (results.some((item) => item.id === customer.id)) continue;
        await prisma.customer.update({
          where: { id: customer.id },
          data: { lastSyncAt: new Date(), lastSyncError: message.slice(0, 500) },
        });
        results.push({ id: customer.id, ok: false, error: message });
      }
    }
  }

  for (const id of ids) {
    if (!byId.has(id)) results.push({ id, ok: false, error: 'Pelanggan tidak ditemukan' });
  }

  return summarize(results);
}

function summarize(results: BulkItemResult[]): BulkResult {
  const succeeded = results.filter((item) => item.ok).length;
  return { total: results.length, succeeded, failed: results.length - succeeded, results };
}

/** Aksi massal dari UI. Sinkron memakai jalur batch satu koneksi per router. */
export async function bulkCustomerAction(
  ids: number[],
  action: BulkAction,
  actor = 'admin',
): Promise<BulkResult> {
  const uniqueIds = Array.from(new Set(ids.map(Number).filter((id) => Number.isInteger(id))));
  if (!uniqueIds.length) throw httpError.badRequest('Pilih minimal satu pelanggan');
  if (uniqueIds.length > 500) throw httpError.badRequest('Maksimal 500 pelanggan sekali aksi');

  if (action === 'sync') return bulkSyncCustomers(uniqueIds, actor);

  const results: BulkItemResult[] = [];
  for (const id of uniqueIds) {
    try {
      if (action === 'activate') await activateCustomer(id, actor);
      if (action === 'suspend') await suspendCustomer(id, actor, 'SUSPENDED');
      if (action === 'delete') await removeCustomer(id, actor);
      results.push({ id, ok: true });
    } catch (error) {
      results.push({
        id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return summarize(results);
}
