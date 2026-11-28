import type { RouterDevice } from '@prisma/client';
import { Channel, RouterOSAPI } from 'node-routeros';
import { decryptSecret } from '../lib/crypto';
import type { RosResponse } from '../types/ros';

/**
 * RouterOS 7 mengirim `!empty` saat print tidak menemukan baris.
 * node-routeros 1.6.9 menganggapnya reply asing, lalu menutup channel lebih
 * awal sehingga `!done` berikutnya memicu UNREGISTEREDTAG dan proses mati.
 * Kita abaikan `!empty` dan biarkan `!done` yang menyelesaikan permintaan.
 */
const channelPrototype = Channel.prototype as unknown as {
  processPacket(packet: string[]): void;
};
const originalProcessPacket = channelPrototype.processPacket;

if (!(originalProcessPacket as unknown as { __billingEmptyPatch?: boolean }).__billingEmptyPatch) {
  const patched = function (this: unknown, packet: string[]): void {
    if (packet[0] === '!empty') return;
    originalProcessPacket.call(this, packet);
  };
  (patched as unknown as { __billingEmptyPatch: boolean }).__billingEmptyPatch = true;
  channelPrototype.processPacket = patched;
}

export interface RouterCredentials {
  host: string;
  port: number;
  user: string;
  password: string;
  useTls: boolean;
  rejectUnauthorized: boolean;
}

export type RouterCredentialFields = Pick<
  RouterDevice,
  'host' | 'port' | 'user' | 'passwordEncrypted' | 'useTls' | 'rejectUnauthorized'
>;

export function credentialsFromRouter(router: RouterCredentialFields): RouterCredentials {
  return {
    host: router.host,
    port: router.port,
    user: router.user,
    password: decryptSecret(router.passwordEncrypted),
    useTls: router.useTls,
    rejectUnauthorized: router.rejectUnauthorized,
  };
}

/** Jalankan blok dengan satu koneksi API. Koneksi selalu ditutup di akhir. */
export async function withRouterApi<T>(
  credentials: RouterCredentials,
  work: (api: RouterOSAPI) => Promise<T>,
): Promise<T> {
  const options: ConstructorParameters<typeof RouterOSAPI>[0] = {
    host: credentials.host,
    port: credentials.port,
    user: credentials.user,
    password: credentials.password,
    timeout: 10,
    keepalive: false,
  };

  if (credentials.useTls) {
    options.tls = {
      rejectUnauthorized: credentials.rejectUnauthorized,
    };
  }

  const api = new RouterOSAPI(options);
  await api.connect();

  try {
    return await work(api);
  } finally {
    await api.close().catch(() => undefined);
  }
}

export async function rosWrite(
  api: RouterOSAPI,
  command: string,
  params: string[] = [],
): Promise<RosResponse[]> {
  return (await api.write(command, params)) as unknown as RosResponse[];
}

/** Antre operasi per router supaya tidak ada race condition saat menulis. */
const routerLocks = new Map<number, Promise<void>>();

export async function withRouterLock<T>(
  routerId: number,
  work: () => Promise<T>,
): Promise<T> {
  const previous = routerLocks.get(routerId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => undefined).then(() => gate);

  routerLocks.set(routerId, tail);
  await previous.catch(() => undefined);

  try {
    return await work();
  } finally {
    release();
    if (routerLocks.get(routerId) === tail) routerLocks.delete(routerId);
  }
}

export async function testRouterConnection(
  credentials: RouterCredentials,
): Promise<{ version: string; identity: string }> {
  return withRouterApi(credentials, async (api) => {
    const [resource] = await rosWrite(api, '/system/resource/print');
    const [identity] = await rosWrite(api, '/system/identity/print');
    return {
      version: resource?.version ?? 'unknown',
      identity: identity?.name ?? 'unknown',
    };
  });
}
