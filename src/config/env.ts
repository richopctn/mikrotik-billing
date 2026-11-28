import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL wajib diisi'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET minimal 32 karakter'),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY harus 64 hex karakter (32 bytes)'),
  UPLOAD_DIR: z.string().default('./uploads'),
  ADMIN_USERNAME: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().min(6).default('admin123'),
  EXPIRY_CHECK_INTERVAL_MS: z.coerce.number().int().min(10_000).default(60_000),
  QUEUE_MAX_LIMIT: z.string().default('1M/2M'),
  ISOLATION_URL: z.string().url().default('https://kaliwarunet.my.id/isolir.html'),
  ISOLATION_ALLOWED_LIST: z.string().min(1).default('billing-isolir-allowed'),
  ISOLATION_IPS: z.string().default(''),
  ISOLATION_REDIRECT_ADDRESS: z.string().default(''),
  ISOLATION_REDIRECT_PORT: z.coerce.number().int().positive().default(8081),
  // Kosongkan untuk memakai firewall/NAT redirect. Isi nama interface untuk Hotspot.
  HOTSPOT_INTERFACE: z.string().default(''),
  HOTSPOT_PROFILE: z.string().default('default'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Konfigurasi .env tidak valid:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
