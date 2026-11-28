import { promises as dns } from 'node:dns';
import type { RouterOSAPI } from 'node-routeros';
import { env } from '../config/env';
import {
  DEFAULT_ISOLATION_URL,
  ISOLATION_MARK,
  isRosUnknownParameterError,
  isolationFilterRules,
  isolationHostnames,
} from '../lib/isolation';
import { logger } from '../lib/logger';
import type { RosResponse } from '../types/ros';
import { rosWrite } from './client';

const FALLBACK_IPS = [
  '185.199.108.153',
  '185.199.109.153',
  '185.199.110.153',
  '185.199.111.153',
];

const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));

function isolationUrl(): string {
  return env.ISOLATION_URL || DEFAULT_ISOLATION_URL;
}

function isManaged(row: RosResponse, mark = ISOLATION_MARK): boolean {
  return String(row.comment ?? '').startsWith(mark);
}

async function allowedIps(): Promise<string[]> {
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
    logger.warn('Gagal resolve IP halaman isolir, memakai daftar default', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return FALLBACK_IPS;
}

async function ensureAllowedAddressList(
  api: RouterOSAPI,
  ips: string[],
): Promise<void> {
  const list = env.ISOLATION_ALLOWED_LIST;
  const rows = await rosWrite(api, '/ip/firewall/address-list/print', [`?list=${list}`]);

  for (const row of rows.filter((item) => isManaged(item))) {
    if (!ips.includes(String(row.address))) {
      await rosWrite(api, '/ip/firewall/address-list/remove', [`=.id=${row['.id']}`]);
    }
  }

  for (const address of ips) {
    const row = rows.find((item) => String(item.address) === address);
    if (!row) {
      await rosWrite(api, '/ip/firewall/address-list/add', [
        `=list=${list}`,
        `=address=${address}`,
        `=comment=${ISOLATION_MARK} halaman isolir`,
      ]);
    } else if (isManaged(row) && String(row.comment) !== `${ISOLATION_MARK} halaman isolir`) {
      await rosWrite(api, '/ip/firewall/address-list/set', [
        `=.id=${row['.id']}`,
        `=comment=${ISOLATION_MARK} halaman isolir`,
      ]);
    }
  }
}

async function ensureDnsEntries(
  api: RouterOSAPI,
  expiredList: string,
  ips: string[],
): Promise<void> {
  const address = ips[0] ?? FALLBACK_IPS[0];
  const desired = isolationHostnames(isolationUrl()).map((name) => ({
    name,
    address,
    comment: `${ISOLATION_MARK} DNS ${name}`,
  }));
  const rows = await rosWrite(api, '/ip/dns/static/print');

  // RouterOS 6 tidak menerima parameter address-list pada /ip/dns/static.
  // Deteksi dari entri yang sudah ada, lalu fallback saat add/set pertama kali.
  let addressListSupported = !rows.some(
    (item) => isManaged(item) && String(item['address-list'] ?? '') === '',
  );
  const withoutAddressList = (params: string[]) =>
    params.filter((param) => !param.startsWith('=address-list='));
  const dnsWrite = async (command: string, params: string[]) => {
    if (!addressListSupported) return rosWrite(api, command, withoutAddressList(params));
    try {
      return await rosWrite(api, command, params);
    } catch (error) {
      if (!isRosUnknownParameterError(error)) throw error;
      addressListSupported = false;
      return rosWrite(api, command, withoutAddressList(params));
    }
  };

  for (const row of rows.filter((item) => isManaged(item))) {
    if (!desired.some((item) => item.name === row.name)) {
      await rosWrite(api, '/ip/dns/static/remove', [`=.id=${row['.id']}`]);
    }
  }

  for (const item of desired) {
    const row = rows.find((existing) => String(existing.name) === item.name);
    if (!row) {
      await dnsWrite('/ip/dns/static/add', [
        `=name=${item.name}`,
        '=type=A',
        `=address=${item.address}`,
        `=address-list=${expiredList}`,
        `=comment=${item.comment}`,
      ]);
    } else if (
      String(row.address) !== item.address ||
      (addressListSupported && String(row['address-list'] ?? '') !== expiredList) ||
      !isManaged(row)
    ) {
      await dnsWrite('/ip/dns/static/set', [
        `=.id=${row['.id']}`,
        '=type=A',
        `=address=${item.address}`,
        `=address-list=${expiredList}`,
        `=comment=${item.comment}`,
      ]);
    }
  }
}

async function ensureFilterRules(api: RouterOSAPI, expiredList: string): Promise<void> {
  const allowedList = env.ISOLATION_ALLOWED_LIST;
  const rules = isolationFilterRules(
    expiredList,
    allowedList,
    env.ISOLATION_REDIRECT_ADDRESS ? env.ISOLATION_REDIRECT_PORT : undefined,
  );
  const rows = await rosWrite(api, '/ip/firewall/filter/print');
  const managed = rows.filter((row) => isManaged(row, `${ISOLATION_MARK}-`));

  // Bangun ulang aturan yang kita kelola agar urutannya selalu benar.
  // API menerima place-before hanya jika diisi ID rule yang sudah ada,
  // jadi rule ditambahkan dari bawah ke atas.
  for (const row of managed) {
    await rosWrite(api, '/ip/firewall/filter/remove', [`=.id=${row['.id']}`]);
  }

  let previousId: string | undefined;
  for (const rule of [...rules].reverse()) {
    const params = [...rule.params, `=comment=${rule.comment}`];
    if (previousId) params.push(`=place-before=${previousId}`);
    const rows = await rosWrite(api, '/ip/firewall/filter/add', params);
    const id = rows[0]?.ret;
    if (id) previousId = String(id);
  }
}

async function ensureRedirectNat(api: RouterOSAPI, expiredList: string): Promise<void> {
  if (!env.ISOLATION_REDIRECT_ADDRESS) return;

  const mark = `${ISOLATION_MARK}-REDIRECT-HTTP`;
  const rows = await rosWrite(api, '/ip/firewall/nat/print');
  for (const row of rows.filter((item) => String(item.comment) === mark)) {
    await rosWrite(api, '/ip/firewall/nat/remove', [`=.id=${row['.id']}`]);
  }

  const params = [
    '=chain=dstnat',
    '=protocol=tcp',
    '=dst-port=80',
    `=src-address-list=${expiredList}`,
    '=dst-address-type=!local',
    `=dst-address-list=!${env.ISOLATION_ALLOWED_LIST}`,
    '=action=dst-nat',
    `=to-addresses=${env.ISOLATION_REDIRECT_ADDRESS}`,
    `=to-ports=${env.ISOLATION_REDIRECT_PORT}`,
    `=comment=${mark}`,
  ];
  const firstDstnat = rows.find((row) => row.chain === 'dstnat');
  if (firstDstnat?.['.id']) params.push(`=place-before=${firstDstnat['.id']}`);
  await rosWrite(api, '/ip/firewall/nat/add', params);
}

/**
 * Pasang aturan isolir sekali per router. Dipanggil saat pelanggan disuspend
 * sehingga IP di billing-expired otomatis diarahkan ke halaman pembayaran.
 */
export async function ensureIsolationRules(
  api: RouterOSAPI,
  expiredList: string,
): Promise<void> {
  const ips = await allowedIps();
  const listIps = env.ISOLATION_REDIRECT_ADDRESS
    ? unique([...ips, env.ISOLATION_REDIRECT_ADDRESS])
    : ips;
  await ensureAllowedAddressList(api, listIps);
  await ensureDnsEntries(api, expiredList, ips);
  await ensureFilterRules(api, expiredList);
  await ensureRedirectNat(api, expiredList);
}
