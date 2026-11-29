import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL wajib diisi'),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET minimal 32 karakter')
    .refine((value) => !/ganti|changeme|replace|default/i.test(value), {
      message: 'JWT_SECRET masih memakai nilai placeholder',
    }),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY harus 64 hex karakter (32 bytes)')
    .refine(
      (value) => !/^(0123456789abcdef){4}$|^0{64}$|^f{64}$/i.test(value),
      { message: 'ENCRYPTION_KEY masih memakai nilai placeholder' },
    ),
  UPLOAD_DIR: z.string().default('./uploads'),
  ADMIN_USERNAME: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().min(6).default('admin123'),
  EXPIRY_CHECK_INTERVAL_MS: z.coerce.number().int().min(10_000).default(60_000),
  QUEUE_MAX_LIMIT: z.string().default('1M/2M'),
  BACKUP_DIR: z.string().default('./backups'),
  BACKUP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  BACKUP_INTERVAL_MS: z.coerce.number().int().min(60_000).default(3_600_000),
  BACKUP_RETENTION: z.coerce.number().int().min(1).max(500).default(48),
  TRAFFIC_SAMPLE_INTERVAL_MS: z.coerce.number().int().min(10_000).default(60_000),
  TRAFFIC_SAMPLE_RETENTION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  TELEGRAM_BOT_TOKEN: z.string().default(''),
  TELEGRAM_CHAT_ID: z.string().default(''),
  ISOLATION_URL: z.string().url().default('https://kaliwarunet.my.id/isolir.html'),
  ISOLATION_ALLOWED_LIST: z.string().min(1).default('billing-isolir-allowed'),
  ISOLATION_IPS: z.string().default(''),
  ISOLATION_REDIRECT_ADDRESS: z.string().default(''),
  ISOLATION_REDIRECT_PORT: z.coerce.number().int().positive().default(8081),
  // Kosongkan untuk memakai firewall/NAT redirect. Isi nama interface untuk Hotspot.
  HOTSPOT_INTERFACE: z.string().default(''),
  HOTSPOT_PROFILE: z.string().default('default'),
  // OLT EPON (GoAhead Web GUI). Kredensial hanya dipakai server, tidak dikirim ke browser.
  OLT_BASE_URL: z.string().default('http://192.168.44.10'),
  OLT_USERNAME: z.string().default(''),
  OLT_PASSWORD: z.string().default(''),
  OLT_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(8000),
  OLT_CACHE_MS: z.coerce.number().int().min(0).default(30_000),
  OLT_SYNC_INTERVAL_MS: z.coerce.number().int().min(10_000).default(30_000),
  OLT_NAME: z.string().default('OLT 1 · Utama'),
  OLT2_BASE_URL: z.string().default('http://192.168.58.164'),
  OLT2_NAME: z.string().default('OLT 2 · Wora Wari'),
  OLT2_USERNAME: z.string().default(''),
  OLT2_PASSWORD: z.string().default(''),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Konfigurasi .env tidak valid:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
