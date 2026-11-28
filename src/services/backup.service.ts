import { promises as fs } from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { credentialsFromRouter, rosWrite, withRouterApi } from '../mikrotik/client';
import { httpError } from '../lib/http-error';

export interface BackupResult {
  file: string;
  bytes: number;
  routers?: Array<{ id: number; name: string; file: string; bytes: number }>;
}

function backupDir(): string {
  return path.resolve(env.BACKUP_DIR);
}

/** Nama file backup hanya boleh nama file polos, tidak boleh path relatif/absolute. */
export function resolveBackupFile(name: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes('..')) {
    throw httpError.badRequest('Nama file backup tidak valid');
  }
  return path.join(backupDir(), name);
}

export async function deleteBackup(name: string): Promise<{ name: string }> {
  const file = resolveBackupFile(name);
  await fs.unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  return { name };
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function writeJson(file: string, payload: unknown): Promise<number> {
  const json = JSON.stringify(payload, null, 2);
  await fs.writeFile(file, json, 'utf8');
  return Buffer.byteLength(json, 'utf8');
}

async function pruneBackups(): Promise<void> {
  const entries = await fs.readdir(backupDir(), { withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const full = path.join(backupDir(), entry.name);
        const stat = await fs.stat(full);
        return { full, mtime: stat.mtimeMs };
      }),
  );
  files.sort((a, b) => b.mtime - a.mtime);
  for (const file of files.slice(env.BACKUP_RETENTION)) {
    await fs.unlink(file.full).catch(() => undefined);
  }
}

function resolveDatabaseFile(): string {
  const raw = env.DATABASE_URL.replace(/^file:/, '');
  if (!raw) throw httpError.badRequest('DATABASE_URL bukan file SQLite');
  const candidates = path.isAbsolute(raw)
    ? [raw]
    : [path.resolve(process.cwd(), 'prisma', raw), path.resolve(process.cwd(), raw)];
  return candidates[0];
}

/** Salin file SQLite (tanpa mengganggu koneksi Prisma yang sedang aktif). */
export async function backupDatabase(): Promise<BackupResult> {
  await fs.mkdir(backupDir(), { recursive: true });
  const source = resolveDatabaseFile();
  const target = path.join(backupDir(), `${stamp()}-database.db`);
  await fs.copyFile(source, target);
  const stat = await fs.stat(target);
  await pruneBackups();
  return { file: path.basename(target), bytes: stat.size };
}

/** Ekspor konfigurasi billing dari satu router ke JSON. */
export async function backupRouterConfig(id: number): Promise<BackupResult> {
  const router = await prisma.routerDevice.findUnique({ where: { id } });
  if (!router) throw httpError.notFound('Router tidak ditemukan');

  await fs.mkdir(backupDir(), { recursive: true });
  const payload = await withRouterApi(credentialsFromRouter(router), async (api) => {
    const [identity, resource, addressLists, queues, filters, nat, dns] = [
      await rosWrite(api, '/system/identity/print'),
      await rosWrite(api, '/system/resource/print'),
      await rosWrite(api, '/ip/firewall/address-list/print'),
      await rosWrite(api, '/queue/simple/print'),
      await rosWrite(api, '/ip/firewall/filter/print'),
      await rosWrite(api, '/ip/firewall/nat/print'),
      await rosWrite(api, '/ip/dns/static/print'),
    ];
    return {
      exportedAt: new Date().toISOString(),
      router: {
        id: router.id,
        name: router.name,
        host: router.host,
        identity: identity[0]?.name ?? null,
        version: resource[0]?.version ?? null,
      },
      billing: {
        activeList: router.activeList,
        expiredList: router.expiredList,
        queuePrefix: router.queuePrefix,
      },
      addressLists,
      queues,
      firewall: { filter: filters, nat },
      dnsStatic: dns,
    };
  });

  const file = path.join(backupDir(), `${stamp()}-router-${router.id}.json`);
  const bytes = await writeJson(file, payload);
  await pruneBackups();
  return { file: path.basename(file), bytes };
}

/** Backup database + seluruh router sekaligus. Router yang mati tidak menggagalkan sisinya. */
export async function backupAll(): Promise<BackupResult> {
  const database = await backupDatabase();
  const routers = await prisma.routerDevice.findMany({
    select: { id: true, name: true },
    orderBy: { id: 'asc' },
  });
  const results: Array<{ id: number; name: string; file: string; bytes: number }> = [];

  for (const router of routers) {
    try {
      const result = await backupRouterConfig(router.id);
      results.push({ id: router.id, name: router.name, file: result.file, bytes: result.bytes });
    } catch (error) {
      logger.warn(`Gagal backup router ${router.name}`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { ...database, routers: results };
}

export async function listBackups(): Promise<
  Array<{ name: string; bytes: number; createdAt: string }>
> {
  await fs.mkdir(backupDir(), { recursive: true });
  const entries = await fs.readdir(backupDir(), { withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const stat = await fs.stat(path.join(backupDir(), entry.name));
        return { name: entry.name, bytes: stat.size, createdAt: stat.mtime.toISOString() };
      }),
  );
  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

let timer: NodeJS.Timeout | undefined;

export function startBackupJob(): void {
  if (!env.BACKUP_ENABLED || timer) return;
  timer = setInterval(() => {
    backupAll()
      .then((result) => logger.info(`Backup otomatis selesai: ${result.file}`))
      .catch((error) =>
        logger.error('Backup otomatis gagal', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  }, env.BACKUP_INTERVAL_MS);
  timer.unref?.();
  logger.info(`Backup otomatis aktif (tiap ${env.BACKUP_INTERVAL_MS} ms)`);
}
