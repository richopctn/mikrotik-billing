import { promises as dns } from 'node:dns';
import type { RouterOSAPI } from 'node-routeros';
import { env } from '../config/env';
import { DEFAULT_ISOLATION_URL, isolationHostnames } from '../lib/isolation';
import { logger } from '../lib/logger';
import type { RosResponse } from '../types/ros';
import { rosWrite } from './client';
import type { ProvisionAction, ProvisionTarget } from './provisioner';

const MARK = 'BILLING-HOTSPOT';
const SERVER_NAME = 'billing-hotspot';
const LOGIN_DIR = 'billing-hotspot';
const DROP_HTTPS_MARK = 'BILLING-HOTSPOT-DROP-HTTPS-CAPTIVE';
const EXPIRED_LIST = 'billing-expired';
const FALLBACK_IPS = [
  '185.199.108.153',
  '185.199.109.153',
  '185.199.110.153',
  '185.199.111.153',
];

const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));
const managed = (row: RosResponse) => String(row.comment ?? '').startsWith(MARK);

export const hotspotEnabled = () => Boolean(env.HOTSPOT_INTERFACE);

function isolationUrl(): string {
  return env.ISOLATION_URL || DEFAULT_ISOLATION_URL;
}

async function isolationIps(): Promise<string[]> {
  const configured = unique(
    env.ISOLATION_IPS.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  if (configured.length) return configured;

  try {
    const host = new URL(isolationUrl()).hostname;
    const resolved = unique(await dns.resolve4(host));
    if (resolved.length) return resolved;
  } catch (error) {
    logger.warn('Gagal resolve IP isolir untuk walled garden, pakai default', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return FALLBACK_IPS;
}

async function ensureServer(api: RouterOSAPI): Promise<void> {
  const rows = await rosWrite(api, '/ip/hotspot/print');
  const existing = rows.find(
    (row) => row.interface === env.HOTSPOT_INTERFACE || row.name === SERVER_NAME,
  );

  if (!existing) {
    await rosWrite(api, '/ip/hotspot/add', [
      `=name=${SERVER_NAME}`,
      `=interface=${env.HOTSPOT_INTERFACE}`,
      `=profile=${env.HOTSPOT_PROFILE}`,
      '=disabled=false',
    ]);
  } else if (
    String(existing.profile ?? '') !== env.HOTSPOT_PROFILE ||
    String(existing.interface ?? '') !== env.HOTSPOT_INTERFACE ||
    String(existing.name ?? '') !== SERVER_NAME ||
    String(existing.disabled ?? 'false') !== 'false'
  ) {
    await rosWrite(api, '/ip/hotspot/set', [
      `=.id=${existing['.id']}`,
      `=name=${SERVER_NAME}`,
      `=interface=${env.HOTSPOT_INTERFACE}`,
      `=profile=${env.HOTSPOT_PROFILE}`,
      '=disabled=false',
    ]);
  }

  const profiles = await rosWrite(api, '/ip/hotspot/profile/print', [
    `?name=${env.HOTSPOT_PROFILE}`,
  ]);
  const profile = profiles[0];
  if (
    profile &&
    String(profile['html-directory-override'] ?? '') !== LOGIN_DIR
  ) {
    await rosWrite(api, '/ip/hotspot/profile/set', [
      `=.id=${profile['.id']}`,
      `=html-directory-override=${LOGIN_DIR}`,
    ]);
  }
}

async function ensureWalledGarden(api: RouterOSAPI): Promise<void> {
  const ips = await isolationIps();
  const hosts = isolationHostnames(isolationUrl());
  // API Hotspot tidak menerima dst-address di walled garden, jadi IP juga
  // didaftarkan sebagai dst-host.
  const desired = [...hosts, ...ips].map((host) => ({
    key: `host:${host}`,
    params: [`=dst-host=${host}`],
  }));

  const rows = await rosWrite(api, '/ip/hotspot/walled-garden/print');
  for (const row of rows.filter(managed)) {
    await rosWrite(api, '/ip/hotspot/walled-garden/remove', [`=.id=${row['.id']}`]);
  }

  for (const item of desired) {
    await rosWrite(api, '/ip/hotspot/walled-garden/add', [
      '=action=allow',
      ...item.params,
      `=comment=${MARK} ${item.key}`,
    ]);
  }
}

async function ensureLoginPage(api: RouterOSAPI): Promise<void> {
  if (!env.ISOLATION_REDIRECT_ADDRESS) return;

  const loginPath = `${LOGIN_DIR}/login.html`;
  const files = await rosWrite(api, '/file/print', [`?name=${loginPath}`]);
  if (files.length) return;

  const url =
    `http://${env.ISOLATION_REDIRECT_ADDRESS}:${env.ISOLATION_REDIRECT_PORT}` +
    '/hotspot-login.html';

  try {
    await rosWrite(api, '/tool/fetch', [
      `=url=${url}`,
      `=dst-path=${loginPath}`,
      '=duration=15s',
    ]);
  } catch (error) {
    logger.warn('Gagal menyalin halaman login Hotspot ke router', {
      error: error instanceof Error ? error.message : String(error),
      url,
    });
  }
}

/**
 * RouterOS mengarahkan probe captive portal HTTPS ke port 64875 yang tidak
 * punya sertifikat valid. Untuk pelanggan di billing-expired, port itu kita
 * blokir supaya OS jatuh ke probe HTTP dan mendapatkan halaman isolir.
 * Backbone/infra tidak masuk address-list tersebut, jadi tidak terkena.
 */
async function ensureCaptiveHttpOnly(api: RouterOSAPI): Promise<void> {
  const rows = await rosWrite(api, '/ip/firewall/filter/print');
  for (const row of rows.filter((item) => item.comment === DROP_HTTPS_MARK)) {
    await rosWrite(api, '/ip/firewall/filter/remove', [`=.id=${row['.id']}`]);
  }

  const firstInput = rows.find(
    (row) => row.chain === 'input' && row.comment !== DROP_HTTPS_MARK,
  );
  // Hanya pelanggan ber-status expired/suspended yang perlu dipaksa memakai
  // probe HTTP. Backbone/infra tidak masuk address-list ini, jadi tidak kena.
  const params = [
    '=chain=input',
    `=src-address-list=${EXPIRED_LIST}`,
    '=protocol=tcp',
    '=dst-port=64875',
    '=action=drop',
    `=comment=${DROP_HTTPS_MARK}`,
  ];
  if (firstInput?.['.id']) params.push(`=place-before=${firstInput['.id']}`);
  await rosWrite(api, '/ip/firewall/filter/add', params);
}

let infrastructurePromise: Promise<void> | undefined;

/** Pasang server Hotspot, walled garden, dan halaman login sekali per proses. */
export function ensureHotspotInfrastructure(api: RouterOSAPI): Promise<void> {
  if (!hotspotEnabled()) return Promise.resolve();
  if (!infrastructurePromise) {
    infrastructurePromise = (async () => {
      await ensureServer(api);
      await ensureWalledGarden(api);
      await ensureLoginPage(api);
      await ensureCaptiveHttpOnly(api);
    })().catch((error) => {
      infrastructurePromise = undefined;
      throw error;
    });
  }
  return infrastructurePromise;
}

/**
 * Bypass pelanggan aktif supaya tidak melihat halaman login.
 * Pelanggan tidak aktif sengaja tidak punya binding, sehingga Hotspot
 * menampilkan halaman isolir saat captive portal detection berjalan.
 */
export async function syncHotspotBinding(
  api: RouterOSAPI,
  target: ProvisionTarget,
  action: ProvisionAction,
): Promise<void> {
  if (!hotspotEnabled()) return;

  const rows: RosResponse[] = await rosWrite(api, '/ip/hotspot/ip-binding/print', [
    `?address=${target.ipAddress}`,
  ]);
  const comment = `${MARK} ${target.code} ${target.name}`.slice(0, 90);

  if (action === 'activate') {
    const existing = rows.find((row) => !row['mac-address']);
    if (!existing) {
      await rosWrite(api, '/ip/hotspot/ip-binding/add', [
        `=address=${target.ipAddress}`,
        '=type=bypassed',
        `=comment=${comment}`,
      ]);
    } else if (
      String(existing.type ?? '') !== 'bypassed' ||
      String(existing.comment ?? '') !== comment
    ) {
      await rosWrite(api, '/ip/hotspot/ip-binding/set', [
        `=.id=${existing['.id']}`,
        '=type=bypassed',
        `=comment=${comment}`,
      ]);
    }
    return;
  }

  for (const row of rows) {
    await rosWrite(api, '/ip/hotspot/ip-binding/remove', [`=.id=${row['.id']}`]);
  }
}
