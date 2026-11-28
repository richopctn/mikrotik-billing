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
  const admin = await prisma.admin.findUnique({ where: { username: input.username } });
  if (!admin || !(await bcrypt.compare(input.password, admin.passwordHash))) {
    throw httpError.unauthorized('Username atau password salah');
  }

  const user = toAuthUser(admin);
  const token = jwt.sign(user, env.JWT_SECRET, { expiresIn: '7d' });
  return { token, admin: user };
}

export function verifyToken(token: string): AuthUser {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (typeof payload === 'string') throw new Error('Format token salah');
    return toAuthUser(payload as AuthUser);
  } catch {
    throw httpError.unauthorized('Token tidak valid atau sudah kedaluarsa');
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}
