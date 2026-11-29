import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { env } from '../config/env';
import { HttpError, httpError } from '../lib/http-error';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { logAudit } from './audit.service';
import { backupDatabase } from './backup.service';

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'utf8');

export interface RestoreResult {
  file: string;
  counts: Record<string, number>;
  adminsRestored: boolean;
  safetyBackup: string;
  note: string;
}

function backupDir(): string {
  return path.resolve(env.BACKUP_DIR);
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sqliteUrl(file: string): string {
  return `file:${file.replace(/\\/g, '/')}`;
}

/**
 * Pulihkan isi database dari file backup SQLite. File disalin ke staging dulu
 * dan dibaca dengan PrismaClient terpisah, sehingga database yang sedang dipakai
 * aplikasi tidak pernah ditimpa langsung saat proses berjalan.
 */
export async function restoreDatabase(
  buffer: Buffer,
  actor: string,
  includeAdmins = false,
  fileName = 'backup.db',
): Promise<RestoreResult> {
  if (!buffer?.length || buffer.length < 100 || !buffer.subarray(0, 16).equals(SQLITE_HEADER)) {
    throw httpError.badRequest('File bukan backup database SQLite yang valid');
  }

  // Snapshot database live sebelum menimpa data, supaya restore bisa dibatalkan.
  const safety = await backupDatabase();
  const originalName = path.basename(String(fileName)).replace(/[\r\n]/g, ' ').slice(0, 120);

  await fs.mkdir(backupDir(), { recursive: true });
  const staging = path.join(backupDir(), `restore-${stamp()}-${randomBytes(3).toString('hex')}.db`);
  await fs.writeFile(staging, buffer);

  const source = new PrismaClient({ datasources: { db: { url: sqliteUrl(staging) } } });

  try {
    await source.$connect();

    const tables = await source.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const names = new Set(tables.map((table) => table.name));
    const required = [
      'Admin',
      'RouterDevice',
      'Plan',
      'Customer',
      'Payment',
      'AuditLog',
      'TrafficSample',
      'Setting',
    ];
    const missing = required.filter((table) => !names.has(table));
    if (missing.length) {
      throw httpError.badRequest(`Backup tidak cocok, tabel hilang: ${missing.join(', ')}`);
    }

    const [admins, routers, plans, customers, payments, logs, samples, settings] =
      await Promise.all([
        source.admin.findMany(),
        source.routerDevice.findMany(),
        source.plan.findMany(),
        source.customer.findMany(),
        source.payment.findMany(),
        source.auditLog.findMany(),
        source.trafficSample.findMany(),
        source.setting.findMany(),
      ]);

    const counts = {
      admins: admins.length,
      routers: routers.length,
      plans: plans.length,
      customers: customers.length,
      payments: payments.length,
      logs: logs.length,
      traffic: samples.length,
      settings: settings.length,
    };

    await prisma.$transaction(async (tx) => {
      // Hapus dari tabel anak ke induk agar foreign key tetap valid.
      await tx.payment.deleteMany();
      await tx.auditLog.deleteMany();
      await tx.trafficSample.deleteMany();
      await tx.customer.deleteMany();
      await tx.plan.deleteMany();
      await tx.routerDevice.deleteMany();
      await tx.setting.deleteMany();
      if (includeAdmins) await tx.admin.deleteMany();

      // Masukkan dari tabel induk ke anak.
      if (includeAdmins) await tx.admin.createMany({ data: admins });
      await tx.routerDevice.createMany({ data: routers });
      await tx.plan.createMany({ data: plans });
      await tx.customer.createMany({ data: customers });
      await tx.trafficSample.createMany({ data: samples });
      await tx.payment.createMany({ data: payments });
      await tx.auditLog.createMany({ data: logs });
      await tx.setting.createMany({ data: settings });
    });

    await logAudit({
      action: 'RESTORE_DATABASE',
      entity: 'Backup',
      actor,
      detail: `Pulihkan ${counts.customers} pelanggan, ${counts.payments} pembayaran dari ${originalName} (snapshot ${safety.file})`,
    });

    logger.info('Restore database selesai', { actor, counts, includeAdmins, safety: safety.file });

    return {
      file: `restore-${stamp()}.db`,
      counts,
      adminsRestored: includeAdmins,
      safetyBackup: safety.file,
      note: `${includeAdmins
        ? 'Semua data termasuk akun admin berhasil dipulihkan.'
        : 'Data billing dipulihkan. Akun admin yang sedang dipakai sengaja tidak ditimpa.'} Snapshot sebelum restore: ${safety.file}.`,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Restore database gagal', { error: message });
    throw httpError.badRequest(`Gagal memulihkan database: ${message}`);
  } finally {
    await source.$disconnect().catch(() => undefined);
    await fs.unlink(staging).catch(() => undefined);
  }
}
