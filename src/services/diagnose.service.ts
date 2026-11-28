import { env } from '../config/env';
import { ISOLATION_MARK, isolationFilterRules } from '../lib/isolation';
import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import {
  credentialsFromRouter,
  rosWrite,
  withRouterApi,
  withRouterLock,
} from '../mikrotik/client';
import type { RosResponse } from '../types/ros';
import { notifyAdmin } from './notify.service';

export interface RouterDiagnosis {
  routerId: number;
  name: string;
  online: boolean;
  checkedAt: string;
  error: string | null;
  identity: string | null;
  version: string | null;
  lists: { active: number; expired: number; allowed: number };
  queues: { total: number; disabled: number };
  isolation: {
    filter: string[];
    nat: string[];
    dns: string[];
    complete: boolean;
    missing: string[];
  };
}

const comments = (rows: RosResponse[], mark: string) =>
  rows
    .filter((row) => String(row.comment ?? '').startsWith(mark))
    .map((row) => String(row.comment));

/** Cek menyeluruh: koneksi, address-list, queue, dan aturan isolir. */
export async function diagnoseRouter(id: number): Promise<RouterDiagnosis> {
  const router = await prisma.routerDevice.findUnique({ where: { id } });
  if (!router) throw httpError.notFound('Router tidak ditemukan');
  const checkedAt = new Date().toISOString();
  const wasOffline = router.status === 'OFFLINE';

  try {
    const result = await withRouterLock(id, () =>
      withRouterApi(credentialsFromRouter(router), async (api) => {
        // node-routeros memakai satu channel per koneksi; antre tiap print.
        const identityRows = await rosWrite(api, '/system/identity/print');
        const resourceRows = await rosWrite(api, '/system/resource/print');
        const listRows = await rosWrite(api, '/ip/firewall/address-list/print');
        const queueRows = await rosWrite(api, '/queue/simple/print');
        const filterRows = await rosWrite(api, '/ip/firewall/filter/print');
        const natRows = await rosWrite(api, '/ip/firewall/nat/print');
        const dnsRows = await rosWrite(api, '/ip/dns/static/print');

        const expectedFilters = isolationFilterRules(router.expiredList, env.ISOLATION_ALLOWED_LIST).map(
          (rule) => rule.comment,
        );
        const expectedNat = env.ISOLATION_REDIRECT_ADDRESS
          ? [`${ISOLATION_MARK}-REDIRECT-HTTP`]
          : [];
        const filter = comments(filterRows, `${ISOLATION_MARK}-`);
        const nat = comments(natRows, `${ISOLATION_MARK}-`);
        const dns = comments(dnsRows, `${ISOLATION_MARK} DNS`);
        const missing = [
          ...expectedFilters.filter((comment) => !filter.includes(comment)),
          ...expectedNat.filter((comment) => !nat.includes(comment)),
        ];

        const counts = new Map<string, number>();
        for (const row of listRows) {
          const list = String(row.list ?? '');
          counts.set(list, (counts.get(list) ?? 0) + 1);
        }

        return {
          routerId: id,
          name: router.name,
          online: true,
          checkedAt,
          error: null,
          identity: identityRows[0]?.name ? String(identityRows[0].name) : null,
          version: resourceRows[0]?.version ? String(resourceRows[0].version) : null,
          lists: {
            active: counts.get(router.activeList) ?? 0,
            expired: counts.get(router.expiredList) ?? 0,
            allowed: counts.get(env.ISOLATION_ALLOWED_LIST) ?? 0,
          },
          queues: {
            total: queueRows.length,
            disabled: queueRows.filter(
              (row) => row.disabled === 'true' || row.disabled === 'yes',
            ).length,
          },
          isolation: { filter, nat, dns, complete: missing.length === 0, missing },
        } satisfies RouterDiagnosis;
      }),
    );

    await prisma.routerDevice.update({
      where: { id },
      data: { status: 'ONLINE', lastCheckedAt: new Date(), lastError: null },
    });
    if (!result.isolation.complete) {
      void notifyAdmin(
        `Router ${router.name}: aturan isolir tidak lengkap (${result.isolation.missing.join(', ')})`,
      );
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.routerDevice.update({
      where: { id },
      data: { status: 'OFFLINE', lastCheckedAt: new Date(), lastError: message.slice(0, 500) },
    });
    if (!wasOffline) void notifyAdmin(`Router ${router.name} OFFLINE: ${message.slice(0, 200)}`);
    return {
      routerId: id,
      name: router.name,
      online: false,
      checkedAt,
      error: message,
      identity: null,
      version: null,
      lists: { active: 0, expired: 0, allowed: 0 },
      queues: { total: 0, disabled: 0 },
      isolation: { filter: [], nat: [], dns: [], complete: false, missing: ['router offline'] },
    };
  }
}
