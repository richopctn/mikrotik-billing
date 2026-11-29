import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import type { AuthUser } from '../types/auth';

export interface LoginInput {
  username: string;
  password: string;
}

const toAuthUser = (admin: { id: number; username: string; role: string }): AuthUser => ({
  id: admin.id,
  username: admin.username,
  role: admin.role,
});

export async function login(input: LoginInput): Promise<{ token: string; admin: AuthUser }> {
  // Username saat dibuat selalu dinormalisasi, jadi login harus memakai aturan yang sama.
  const username = input.username.trim().toLowerCase();
  const admin = await prisma.admin.findUnique({ where: { username } });
  if (!admin || !(await bcrypt.compare(input.password, admin.passwordHash))) {
    throw httpError.unauthorized('Username atau password salah');
  }

  const user: AuthUser = {
    ...toAuthUser(admin),
    sessionVersion: admin.updatedAt.toISOString(),
  };
  const token = jwt.sign(user, env.JWT_SECRET, { expiresIn: '7d' });
  return { token, admin: user };
}

export function verifyToken(token: string): AuthUser {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (typeof payload === 'string') throw new Error('Format token salah');
    const user = payload as AuthUser;
    if (!Number.isInteger(user.id) || typeof user.sessionVersion !== 'string') {
      throw new Error('Format token salah');
    }
    return { ...toAuthUser(user), sessionVersion: user.sessionVersion };
  } catch {
    throw httpError.unauthorized('Token tidak valid atau sudah kedaluarsa');
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function changePassword(
  adminId: number,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const admin = await prisma.admin.findUnique({ where: { id: adminId } });
  if (!admin || !(await bcrypt.compare(currentPassword, admin.passwordHash))) {
    throw httpError.unauthorized('Password lama tidak sesuai');
  }
  if (newPassword.length < 8) {
    throw httpError.badRequest('Password baru minimal 8 karakter');
  }
  await prisma.admin.update({
    where: { id: adminId },
    data: { passwordHash: await hashPassword(newPassword) },
  });
}
