import { prisma } from '../lib/prisma';
import { httpError } from '../lib/http-error';
import { hashPassword } from './auth.service';

const safeAdmin = (admin: {
  id: number;
  username: string;
  name: string;
  role: string;
  createdAt: Date;
}) => ({
  id: admin.id,
  username: admin.username,
  name: admin.name,
  role: admin.role,
  createdAt: admin.createdAt.toISOString(),
});

export async function listAdmins() {
  const admins = await prisma.admin.findMany({ orderBy: { id: 'asc' } });
  return admins.map(safeAdmin);
}

export async function createAdmin(input: {
  username: string;
  name: string;
  password: string;
  role?: string;
}) {
  const username = input.username.trim().toLowerCase();
  const exists = await prisma.admin.findUnique({ where: { username } });
  if (exists) throw httpError.conflict('Username sudah dipakai');
  if (input.password.length < 8) throw httpError.badRequest('Password minimal 8 karakter');

  const admin = await prisma.admin.create({
    data: {
      username,
      name: input.name.trim() || username,
      role: input.role || 'admin',
      passwordHash: await hashPassword(input.password),
    },
  });
  return safeAdmin(admin);
}

export async function updateAdmin(
  id: number,
  input: { name?: string; role?: string; password?: string },
) {
  const admin = await prisma.admin.findUnique({ where: { id } });
  if (!admin) throw httpError.notFound('Admin tidak ditemukan');
  if (input.password && input.password.length < 8) {
    throw httpError.badRequest('Password minimal 8 karakter');
  }

  const updated = await prisma.admin.update({
    where: { id },
    data: {
      name: input.name?.trim() || admin.name,
      role: input.role || admin.role,
      ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}),
    },
  });
  return safeAdmin(updated);
}

export async function deleteAdmin(id: number, actorId: number) {
  if (id === actorId) throw httpError.badRequest('Tidak bisa menghapus akun sendiri');
  const count = await prisma.admin.count();
  if (count <= 1) throw httpError.badRequest('Harus ada minimal satu akun administrator');
  const admin = await prisma.admin.findUnique({ where: { id } });
  if (!admin) throw httpError.notFound('Admin tidak ditemukan');
  await prisma.admin.delete({ where: { id } });
  return { id, username: admin.username };
}
