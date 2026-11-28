import type { RouterOSAPI } from 'node-routeros';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import type { RosResponse } from '../types/ros';
import {
  credentialsFromRouter,
  rosWrite,
  withRouterApi,
  withRouterLock,
  type RouterCredentials,
} from './client';
import {
  ensureHotspotInfrastructure,
  hotspotEnabled,
  syncHotspotBinding,
} from './hotspot';
import { ensureIsolationRules } from './isolation';
import type { RouterDevice } from '@prisma/client';

export type ProvisionAction = 'activate' | 'suspend' | 'remove';

export interface ProvisionTarget {
  code: string;
  name: string;
  ipAddress: string;
  /** Nama queue hasil import tetap dipakai supaya sinkron tidak membuat duplikat. */
  queueName?: string | null;
  activeList: string;
  expiredList: string;
  queuePrefix: string;
  maxLimit: string;
  burstLimit?: string | null;
  burstThreshold?: string | null;
  burstTime?: string | null;
}

export interface KnownRouterIds {
  addressListId?: string | null;
  expiredListId?: string | null;
  queueId?: string | null;
}

export interface ProvisionResult {
  addressListId?: string;
  expiredListId?: string;
  queueId?: string;
}

export interface ProvisionOptions {
  /** Batch sinkron memasang aturan isolir sekali per router. */
  ensureIsolation?: boolean;
}

const commentFor = (target: ProvisionTarget) =>
  `billing:${target.code} ${target.name}`.slice(0, 90);

const queueNameFor = (target: ProvisionTarget) =>
  target.queueName || `${target.queuePrefix}${target.code}`;

async function findAddressListId(
  api: RouterOSAPI,
  list: string,
  address: string,
): Promise<string | undefined> {
  const rows: RosResponse[] = await rosWrite(api, '/ip/firewall/address-list/print', [
    `?list=${list}`,
    `?address=${address}`,
  ]);
  return rows[0]?.['.id'];
}

async function findQueueId(api: RouterOSAPI, name: string): Promise<string | undefined> {
  const rows: RosResponse[] = await rosWrite(api, '/queue/simple/print', [
    `?name=${name}`,
  ]);
  return rows[0]?.['.id'];
}

async function tryWrite(
  api: RouterOSAPI,
  command: string,
  params: string[],
): Promise<boolean> {
  try {
    await rosWrite(api, command, params);
    return true;
  } catch (error) {
    logger.warn(`Gagal menjalankan ${command}, akan dicoba ulang`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

function queueParams(target: ProvisionTarget, disabled: boolean): string[] {
  const params = [
    `=name=${queueNameFor(target)}`,
    `=target=${target.ipAddress}/32`,
    `=max-limit=${target.maxLimit}`,
    `=disabled=${disabled ? 'yes' : 'no'}`,
    `=comment=${commentFor(target)}`,
  ];

  if (target.burstLimit) params.push(`=burst-limit=${target.burstLimit}`);
  if (target.burstThreshold) params.push(`=burst-threshold=${target.burstThreshold}`);
  if (target.burstTime) params.push(`=burst-time=${target.burstTime}`);

  return params;
}

async function applyHotspot(
  api: RouterOSAPI,
  target: ProvisionTarget,
  action: ProvisionAction,
): Promise<void> {
  if (!hotspotEnabled()) return;
  try {
    await ensureHotspotInfrastructure(api);
    await syncHotspotBinding(api, target, action);
  } catch (error) {
    logger.warn('Gagal menyinkronkan binding Hotspot pelanggan', {
      error: error instanceof Error ? error.message : String(error),
      code: target.code,
      ip: target.ipAddress,
    });
  }
}

/**
 * ROS 6 dan ROS 7 sama-sama memakai menu /ip/firewall/address-list dan
 * /queue/simple lewat protokol API, jadi satu implementasi ini dipakai keduanya.
 */
export async function apply(
  api: RouterOSAPI,
  target: ProvisionTarget,
  action: ProvisionAction,
  known: KnownRouterIds = {},
  options: ProvisionOptions = {},
): Promise<ProvisionResult> {
  const result: ProvisionResult = {};
  const comment = commentFor(target);
  const queueName = queueNameFor(target);

  // Selalu cari entri yang sudah ada di router. Ini membuat sinkronisasi
  // idempoten walaupun ID di database hilang atau belum tersimpan.
  let activeId = await findAddressListId(api, target.activeList, target.ipAddress);
  let expiredId = await findAddressListId(api, target.expiredList, target.ipAddress);
  let queueId = await findQueueId(api, queueName);

  if (action === 'activate') {
    if (expiredId) {
      await rosWrite(api, '/ip/firewall/address-list/remove', [`=.id=${expiredId}`]);
      expiredId = undefined;
    }

    if (activeId) {
      await rosWrite(api, '/ip/firewall/address-list/set', [
        `=.id=${activeId}`,
        `=comment=${comment}`,
      ]);
    } else {
      const rows = await rosWrite(api, '/ip/firewall/address-list/add', [
        `=list=${target.activeList}`,
        `=address=${target.ipAddress}`,
        `=comment=${comment}`,
      ]);
      activeId = rows[0]?.ret;
    }

    if (queueId) {
      const success = await tryWrite(api, '/queue/simple/set', [
        `=.id=${queueId}`,
        ...queueParams(target, false),
      ]);
      if (!success) queueId = undefined;
    }
    if (!queueId) queueId = await findQueueId(api, queueName);
    if (queueId) {
      await rosWrite(api, '/queue/simple/set', [
        `=.id=${queueId}`,
        ...queueParams(target, false),
      ]);
    } else {
      const rows = await rosWrite(api, '/queue/simple/add', queueParams(target, false));
      queueId = rows[0]?.ret;
    }

    await applyHotspot(api, target, 'activate');

    result.addressListId = activeId;
    result.queueId = queueId;
    return result;
  }

  if (action === 'suspend') {
    if (activeId) {
      await rosWrite(api, '/ip/firewall/address-list/remove', [`=.id=${activeId}`]);
      activeId = undefined;
    }

    if (!expiredId) {
      const rows = await rosWrite(api, '/ip/firewall/address-list/add', [
        `=list=${target.expiredList}`,
        `=address=${target.ipAddress}`,
        `=comment=EXPIRED - ${comment}`,
      ]);
      expiredId = rows[0]?.ret;
    }

    if (hotspotEnabled()) {
      // Hotspot yang menangani redirect captive portal, jadi aturan
      // firewall/NAT isolir lama tidak dipasang lagi.
      await applyHotspot(api, target, 'suspend');
    } else if (options.ensureIsolation !== false) {
      // Jangan mengklaim suspend berhasil bila rule firewall gagal dipasang.
      await ensureIsolationRules(api, target.expiredList);
    }

    if (!queueId) queueId = await findQueueId(api, queueName);
    if (queueId) {
      await tryWrite(api, '/queue/simple/set', [
        `=.id=${queueId}`,
        `=disabled=yes`,
      ]);
    }

    result.expiredListId = expiredId;
    result.queueId = queueId;
    return result;
  }

  if (activeId) await rosWrite(api, '/ip/firewall/address-list/remove', [`=.id=${activeId}`]);
  if (expiredId) await rosWrite(api, '/ip/firewall/address-list/remove', [`=.id=${expiredId}`]);

  if (!queueId) queueId = await findQueueId(api, queueName);
  if (queueId) await rosWrite(api, '/queue/simple/remove', [`=.id=${queueId}`]);

  await applyHotspot(api, target, 'remove');

  return result;
}

export async function syncCustomer(
  router: RouterDevice,
  target: ProvisionTarget,
  action: ProvisionAction,
  known: KnownRouterIds = {},
): Promise<ProvisionResult> {
  return withRouterLock(router.id, () =>
    withRouterApi(credentialsFromRouter(router), async (api) =>
      apply(api, target, action, known),
    ),
  );
}

export async function syncCustomerWithCredentials(
  routerId: number,
  credentials: RouterCredentials,
  target: ProvisionTarget,
  action: ProvisionAction,
  known: KnownRouterIds = {},
): Promise<ProvisionResult> {
  return withRouterLock(routerId, () =>
    withRouterApi(credentials, async (api) => apply(api, target, action, known)),
  );
}
