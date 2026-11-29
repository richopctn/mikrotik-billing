import { httpError } from '../lib/http-error';
import { encryptSecret } from '../lib/crypto';
import { prisma } from '../lib/prisma';
import { testRouterConnection } from '../mikrotik/client';
import { credentialsFromRouter } from '../mikrotik/client';

export interface RouterInput {
  name: string;
  host: string;
  port?: number;
  user: string;
  password?: string;
  useTls?: boolean;
  rejectUnauthorized?: boolean;
  activeList?: string;
  expiredList?: string;
  queuePrefix?: string;
}

/** Jangan kirim secret terenkripsi ke browser; UI tidak memerlukannya. */
export function sanitizeRouter<T extends { passwordEncrypted?: string | null }>(router: T) {
  const safe = { ...router } as T & { passwordEncrypted?: string | null };
  delete safe.passwordEncrypted;
  return safe as Omit<T, 'passwordEncrypted'>;
}

export async function listRouters() {
  return prisma.routerDevice.findMany({
    include: { _count: { select: { customers: true, plans: true } } },
    orderBy: { id: 'desc' },
  });
}

export async function getRouter(id: number) {
  const router = await prisma.routerDevice.findUnique({ where: { id } });
  if (!router) throw httpError.notFound('Router tidak ditemukan');
  return router;
}

export async function createRouter(input: RouterInput) {
  if (!input.password) throw httpError.badRequest('Password API router wajib diisi');

  try {
    return await prisma.routerDevice.create({
      data: {
        name: input.name,
        host: input.host,
        port: input.port ?? (input.useTls ? 8729 : 8728),
        user: input.user,
        passwordEncrypted: encryptSecret(input.password),
        useTls: input.useTls ?? false,
        rejectUnauthorized: input.rejectUnauthorized ?? false,
        activeList: input.activeList || 'billing-active',
        expiredList: input.expiredList || 'billing-expired',
        queuePrefix: input.queuePrefix || 'bill-',
      },
    });
  } catch (error) {
    if (isUniqueError(error)) throw httpError.conflict('Nama router sudah dipakai');
    throw error;
  }
}

export async function updateRouter(id: number, input: Partial<RouterInput>) {
  await getRouter(id);

  const data: Record<string, unknown> = { ...input };
  delete data.password;
  if (input.password) data.passwordEncrypted = encryptSecret(input.password);

  try {
    return await prisma.routerDevice.update({
      where: { id },
      data: data as never,
    });
  } catch (error) {
    if (isUniqueError(error)) throw httpError.conflict('Nama router sudah dipakai');
    throw error;
  }
}

export async function deleteRouter(id: number) {
  const used = await prisma.customer.count({ where: { routerId: id } });
  if (used > 0) {
    throw httpError.conflict(`Router masih dipakai ${used} pelanggan`);
  }
  await prisma.routerDevice.delete({ where: { id } });
}

export async function checkRouter(id: number) {
  const router = await getRouter(id);
  try {
    const info = await testRouterConnection(credentialsFromRouter(router));
    await prisma.routerDevice.update({
      where: { id },
      data: { status: 'ONLINE', lastCheckedAt: new Date(), lastError: null },
    });
    return { ok: true, ...info };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.routerDevice.update({
      where: { id },
      data: { status: 'OFFLINE', lastCheckedAt: new Date(), lastError: message.slice(0, 500) },
    });
    throw httpError.badRequest(`Gagal terhubung ke router: ${message}`);
  }
}

function isUniqueError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}
