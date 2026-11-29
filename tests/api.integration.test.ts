import { execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dbDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'billing-api-test-'));
const dbFile = path.join(dbDir, 'test.db');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = `file:${dbFile.replace(/\\/g, '/')}`;
process.env.JWT_SECRET = 'x'.repeat(48);
process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.BACKUP_ENABLED = 'false';
process.env.TRAFFIC_SAMPLE_INTERVAL_MS = '60000';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_CHAT_ID = '';
process.env.BACKUP_DIR = path.join(dbDir, 'backups');

execFileSync(
  process.execPath,
  [path.resolve(__dirname, '../node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
  {
    cwd: path.resolve(__dirname, '..'),
    env: process.env,
    stdio: 'pipe',
  },
);

const { default: app } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { hashPassword } = await import('../src/services/auth.service');
const { encryptSecret } = await import('../src/lib/crypto');

let token = '';
let routerId = 0;

async function auth() {
  return { Authorization: `Bearer ${token}` };
}

beforeAll(async () => {
  await prisma.admin.create({
    data: {
      username: 'rico2020',
      name: 'Admin Test',
      passwordHash: await hashPassword('2020rico'),
    },
  });
  const router = await prisma.routerDevice.create({
    data: {
      name: 'Router Test',
      host: '127.0.0.1',
      port: 1,
      user: 'test',
      passwordEncrypted: encryptSecret('test'),
    },
  });
  routerId = router.id;

  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'rico2020', password: '2020rico' });
  expect(login.status).toBe(200);
  token = login.body.data.token;
});

afterAll(async () => {
  await prisma.$disconnect();
  await fs.rm(dbDir, { recursive: true, force: true }).catch(() => undefined);
});

describe('API integration', () => {
  it('login berhasil dan endpoint terlindungi menolak token salah', async () => {
    expect(token.length).toBeGreaterThan(20);
    const denied = await request(app).get('/api/customers').set('Authorization', 'Bearer salah');
    expect(denied.status).toBe(401);
    expect(denied.body.success).toBe(false);
  });

  it('menolak IP dobel pada router yang sama', async () => {
    const payload = {
      code: 'TEST-UNIK',
      name: 'Pelanggan Test',
      ipAddress: '10.10.10.10',
      routerId,
      status: 'PENDING',
    };
    const first = await request(app).post('/api/customers').set(await auth()).send(payload);
    expect(first.status).toBe(201);

    const duplicate = await request(app)
      .post('/api/customers')
      .set(await auth())
      .send({ ...payload, code: 'TEST-DOBEL' });
    expect(duplicate.status).toBe(409);
  });

  it('validasi aksi massal', async () => {
    const response = await request(app)
      .post('/api/customers/bulk')
      .set(await auth())
      .send({ ids: [], action: 'sync' });
    expect(response.status).toBe(400);
  });

  it('nomor WA bisa disimpan tanpa sinkron RouterOS', async () => {
    const customer = await prisma.customer.create({
      data: {
        code: 'TEST-WA',
        name: 'Pelanggan WA',
        ipAddress: '10.10.10.20',
        routerId,
        status: 'PENDING',
        phone: null,
      },
    });
    const syncBefore = await prisma.auditLog.count({
      where: { action: { startsWith: 'SYNC_' } },
    });

    const response = await request(app)
      .put(`/api/customers/${customer.id}/phone`)
      .set(await auth())
      .send({ phone: '6281234567890' });

    expect(response.status).toBe(200);
    expect(response.body.data.phone).toBe('6281234567890');
    expect(await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).toMatchObject({
      phone: '6281234567890',
    });
    expect(
      await prisma.auditLog.count({ where: { action: { startsWith: 'SYNC_' } } }),
    ).toBe(syncBefore);
  });

  it('approve pembayaran idempoten', async () => {
    const plan = await prisma.plan.create({
      data: {
        name: 'Paket Test',
        price: 1000,
        durationDays: 30,
        maxLimit: '1M/1M',
        routerId,
      },
    });
    const customer = await prisma.customer.create({
      data: {
        code: 'TEST-BAYAR',
        name: 'Pembayar Test',
        ipAddress: '10.10.10.11',
        routerId,
        planId: plan.id,
        status: 'EXPIRED',
      },
    });
    const payment = await prisma.payment.create({
      data: { customerId: customer.id, amount: 1000, status: 'PENDING' },
    });

    const first = await request(app)
      .post(`/api/payments/${payment.id}/approve`)
      .set(await auth());
    expect(first.status).toBe(200);
    expect(first.body.data.syncError).toBeTruthy(); // router dummy tidak aktif

    const second = await request(app)
      .post(`/api/payments/${payment.id}/approve`)
      .set(await auth());
    expect(second.status).toBe(409);

    const approvedCount = await prisma.payment.count({
      where: { id: payment.id, status: 'APPROVED' },
    });
    expect(approvedCount).toBe(1);
    const auditCount = await prisma.auditLog.count({
      where: { action: 'APPROVE_PAYMENT', entityId: payment.id },
    });
    expect(auditCount).toBe(1);
  });

  it('pembayaran manual langsung disetujui dan memperpanjang pelanggan', async () => {
    const plan = await prisma.plan.create({
      data: {
        name: 'Paket Manual',
        price: 2000,
        durationDays: 30,
        maxLimit: '1M/1M',
        routerId,
      },
    });
    const customer = await prisma.customer.create({
      data: {
        code: 'TEST-MANUAL',
        name: 'Pembayar Manual',
        ipAddress: '10.10.10.12',
        routerId,
        planId: plan.id,
        status: 'EXPIRED',
      },
    });

    const response = await request(app)
      .post('/api/payments/manual')
      .set(await auth())
      .send({
        customerId: customer.id,
        amount: 2000,
        method: 'TUNAI',
        referenceNo: 'MAN-1',
        note: 'Bayar di kantor',
      });

    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe('APPROVED');

    const updated = await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(updated.status).toBe('ACTIVE');
    expect(updated.activeUntil).toBeTruthy();

    const audits = await prisma.auditLog.findMany({
      where: {
        entity: 'Payment',
        entityId: response.body.data.id,
        action: { in: ['CREATE_PAYMENT', 'APPROVE_PAYMENT'] },
      },
    });
    expect(audits).toHaveLength(2);
  });

  it('validasi pembayaran manual tanpa pelanggan', async () => {
    const response = await request(app)
      .post('/api/payments/manual')
      .set(await auth())
      .send({ amount: 1000 });
    expect(response.status).toBe(400);
  });

  it('audit log bisa difilter berdasarkan actor', async () => {
    await prisma.auditLog.createMany({
      data: [
        { action: 'TEST_A', entity: 'Test', actor: 'rico2020' },
        { action: 'TEST_B', entity: 'Test', actor: 'lain' },
      ],
    });
    const response = await request(app)
      .get('/api/audit-logs?actor=rico2020&action=TEST&limit=50')
      .set(await auth());
    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].action).toBe('TEST_A');
  });

  it('riwayat traffic mengembalikan sampel yang tersimpan', async () => {
    await prisma.trafficSample.create({
      data: { rxBps: 100, txBps: 50, activeCustomers: 7, routers: '[]' },
    });
    const response = await request(app)
      .get('/api/traffic/history?minutes=60')
      .set(await auth());
    expect(response.status).toBe(200);
    expect(response.body.data.length).toBeGreaterThanOrEqual(1);
    expect(response.body.data[0].rxBps).toBe(100);
  });

  it('pengaturan aplikasi bisa disimpan dan dibaca', async () => {
    const saved = await request(app)
      .put('/api/settings')
      .set(await auth())
      .send({ bankName: 'BCA', bankAccount: '1234567890', invoicePrefix: 'INVTEST' });
    expect(saved.status).toBe(200);
    expect(saved.body.data.bankName).toBe('BCA');

    const loaded = await request(app).get('/api/settings').set(await auth());
    expect(loaded.body.data.invoicePrefix).toBe('INVTEST');

    const status = await request(app).get('/api/settings/status').set(await auth());
    expect(status.status).toBe(200);
    expect(status.body.data).toHaveProperty('publicPaymentProofs', true);
  });

  it('invoice, laporan keuangan, dan ekspor CSV tersedia', async () => {
    const invoices = await request(app).get('/api/invoices').set(await auth());
    expect(invoices.status).toBe(200);
    expect(invoices.body.data.some((row: { code: string }) => row.code === 'TEST-BAYAR')).toBe(true);

    const report = await request(app).get('/api/reports').set(await auth());
    expect(report.status).toBe(200);
    expect(report.body.data.totalApproved).toBeGreaterThanOrEqual(1000);

    const csv = await request(app).get('/api/reports/export.csv').set(await auth());
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Tanggal');
  });

  it('login menerima username huruf besar atau spasi', async () => {
    const created = await request(app)
      .post('/api/admins')
      .set(await auth())
      .send({ username: 'CaseUser', name: 'Case User', password: 'rahasia123' });
    expect(created.status).toBe(201);
    expect(created.body.data.username).toBe('caseuser');

    const login = await request(app)
      .post('/api/auth/login')
      .send({ username: '  CASEUSER  ', password: 'rahasia123' });
    expect(login.status).toBe(200);
    expect(login.body.data.admin.username).toBe('caseuser');

    await request(app).delete(`/api/admins/${created.body.data.id}`).set(await auth());
  });

  it('manajemen admin bisa membuat, mengubah, dan menghapus akun', async () => {
    const created = await request(app)
      .post('/api/admins')
      .set(await auth())
      .send({ username: 'operator_test', name: 'Operator', password: 'rahasia123', role: 'operator' });
    expect(created.status).toBe(201);

    const updated = await request(app)
      .put(`/api/admins/${created.body.data.id}`)
      .set(await auth())
      .send({ name: 'Operator Updated' });
    expect(updated.body.data.name).toBe('Operator Updated');

    const operatorLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'operator_test', password: 'rahasia123' });
    const operatorToken = operatorLogin.body.data.token;
    const denied = await request(app)
      .get('/api/admins')
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(denied.status).toBe(403);

    const removed = await request(app)
      .delete(`/api/admins/${created.body.data.id}`)
      .set(await auth());
    expect(removed.status).toBe(200);

    const self = await request(app)
      .get('/api/auth/me')
      .set(await auth());
    const ownId = self.body.data.admin.id;
    const forbidden = await request(app).delete(`/api/admins/${ownId}`).set(await auth());
    expect(forbidden.status).toBe(400);
  });

  it('backup database bisa dibuat, diunduh, dan dipulihkan', async () => {
    const created = await request(app).post('/api/backup/database').set(await auth());
    expect(created.status).toBe(200);
    const file = created.body.data.file;
    expect(file).toMatch(/-database\.db$/);

    const listed = await request(app).get('/api/backup').set(await auth());
    expect(listed.body.data.some((row: { name: string }) => row.name === file)).toBe(true);

    const downloaded = await request(app)
      .get(`/api/backup/${file}/download`)
      .set(await auth());
    expect(downloaded.status).toBe(200);

    const before = await prisma.customer.count();
    const buffer = await fs.readFile(path.join(process.env.BACKUP_DIR!, file));
    const restored = await request(app)
      .post('/api/backup/restore')
      .set(await auth())
      .field('includeAdmins', 'false')
      .attach('file', buffer, 'restore.db');
    expect(restored.status).toBe(200);
    expect(restored.body.data.adminsRestored).toBe(false);
    expect(await prisma.customer.count()).toBe(before);
  });
});
