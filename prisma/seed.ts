import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { config } from 'dotenv';

config({ path: '.env' });

const prisma = new PrismaClient();

async function main() {
  const username = process.env.ADMIN_USERNAME ?? 'admin';
  const password = process.env.ADMIN_PASSWORD ?? 'admin123';

  const existing = await prisma.admin.findUnique({ where: { username } });
  if (existing) {
    console.log(`Admin "${username}" sudah ada, tidak diubah.`);
    return;
  }

  await prisma.admin.create({
    data: {
      username,
      name: 'Administrator',
      passwordHash: await bcrypt.hash(password, 10),
      role: 'admin',
    },
  });

  console.log(`Admin dibuat: ${username} / ${password}`);
  console.log('Segera ganti password setelah login!');
}

void main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
