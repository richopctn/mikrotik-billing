/** Ganti password admin langsung di database.
 *  Contoh: npx tsx scripts/set-admin-password.ts rico2020 password-baru
 */
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/services/auth.service';

async function main(): Promise<void> {
  const username = process.argv[2] ?? 'rico2020';
  const password = process.argv[3];
  if (!password) {
    console.error('Usage: npx tsx scripts/set-admin-password.ts <username> <password-baru>');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('Password minimal 8 karakter.');
    process.exit(1);
  }

  const admin = await prisma.admin.update({
    where: { username },
    data: { passwordHash: await hashPassword(password) },
  });
  console.log(`Password admin "${admin.username}" berhasil diganti.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
