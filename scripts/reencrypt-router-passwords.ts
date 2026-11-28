/**
 * Utilitas sekali jalan saat ENCRYPTION_KEY diganti.
 *
 *   npx tsx scripts/reencrypt-router-passwords.ts <old-64-hex> <new-64-hex>
 *
 * Password router dibaca dalam bentuk terenkripsi, didekripsi memakai kunci
 * lama, lalu ditulis ulang memakai kunci baru. Tidak ada plaintext yang
 * dicetak ke konsol atau disimpan ke file.
 */
import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const ALGORITHM = 'aes-256-gcm';

function parseKey(value: string | undefined, label: string): Buffer {
  if (!value || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`${label} harus 64 hex karakter`);
  }
  return Buffer.from(value, 'hex');
}

function decrypt(payload: string, key: Buffer): string {
  const [version, ivHex, tagHex, dataHex] = payload.split(':');
  if (version !== 'v1' || !ivHex || !tagHex || !dataHex) {
    throw new Error('Format password router tidak dikenali');
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

function encrypt(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('hex'),
    cipher.getAuthTag().toString('hex'),
    encrypted.toString('hex'),
  ].join(':');
}

async function main() {
  const oldKey = parseKey(process.argv[2], 'Kunci lama');
  const newKey = parseKey(process.argv[3], 'Kunci baru');
  if (oldKey.equals(newKey)) throw new Error('Kunci lama dan baru harus berbeda');

  const prisma = new PrismaClient();
  try {
    const routers = await prisma.routerDevice.findMany({
      select: { id: true, name: true, passwordEncrypted: true },
    });
    for (const router of routers) {
      const plain = decrypt(router.passwordEncrypted, oldKey);
      await prisma.routerDevice.update({
        where: { id: router.id },
        data: { passwordEncrypted: encrypt(plain, newKey) },
      });
      console.log(`Dienkripsi ulang: ${router.name} (id ${router.id})`);
    }
    console.log(`${routers.length} password router berhasil dienkripsi ulang.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
