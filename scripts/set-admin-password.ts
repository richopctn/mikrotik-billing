/** Ganti kredensial admin langsung di database.
 *  Contoh: npx tsx scripts/set-admin-password.ts rico2020 password-baru [username-baru]
 */
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/services/auth.service';

async function main(): Promise<void> {
  const username = process.argv[2] ?? 'rico2020';
  const password = process.argv[3];
  const newUsername = process.argv[4]?.trim();
  if (!password) {
    console.error('Usage: npx tsx scripts/set-admin-password.ts <username> <password-baru> [username-baru]');
    process.exit(1);
  }
  if (password.length < 8) {
    console.warn('Peringatan: password kurang dari 8 karakter.');
  }

  const admin = await prisma.admin.update({
    where: { username },
    data: {
      username: newUsername || undefined,
      passwordHash: await hashPassword(password),
    },
  });
  console.log(`Kredensial admin berhasil diganti: "${admin.username}".`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
