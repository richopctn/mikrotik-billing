import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { getOltConnectionStats } from './olt.service';

export const SETTING_KEYS = [
  'ispName',
  'ispAddress',
  'ispPhone',
  'bankName',
  'bankAccount',
  'bankHolder',
  'paymentInstructions',
  'invoiceFooter',
  'invoicePrefix',
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];
export type Settings = Record<SettingKey, string>;

export const DEFAULT_SETTINGS: Settings = {
  ispName: 'Kaliwarunet',
  ispAddress: '',
  ispPhone: '',
  bankName: '',
  bankAccount: '',
  bankHolder: '',
  paymentInstructions: 'Transfer ke rekening di atas, lalu kirim bukti bayar melalui menu Kirim Bukti Pembayaran.',
  invoiceFooter: 'Terima kasih telah menjadi pelanggan Kaliwarunet.',
  invoicePrefix: 'INV',
};

export async function getSettings(): Promise<Settings> {
  const rows = await prisma.setting.findMany();
  const result = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if ((SETTING_KEYS as readonly string[]).includes(row.key)) {
      result[row.key as SettingKey] = row.value;
    }
  }
  return result;
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  for (const [key, value] of Object.entries(patch)) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) continue;
    if (typeof value !== 'string' || value.length > 2000) {
      continue;
    }
    await prisma.setting.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });
  }
  return getSettings();
}

/** Informasi lingkungan yang aman ditampilkan (tanpa secret/token). */
export function getRuntimeStatus() {
  const olt = getOltConnectionStats();
  return {
    isolirUrl: env.ISOLATION_URL,
    isolationMode: env.HOTSPOT_INTERFACE ? 'Hotspot' : 'Firewall / NAT redirect',
    backupEnabled: env.BACKUP_ENABLED,
    backupIntervalMinutes: Math.round(env.BACKUP_INTERVAL_MS / 60_000),
    backupRetention: env.BACKUP_RETENTION,
    trafficRetentionDays: env.TRAFFIC_SAMPLE_RETENTION_DAYS,
    telegramEnabled: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
    oltEnabled: Boolean(
      (env.OLT_USERNAME && env.OLT_PASSWORD) || (env.OLT2_USERNAME && env.OLT2_PASSWORD),
    ),
    oltSourceCount:
      Number(Boolean(env.OLT_USERNAME && env.OLT_PASSWORD))
      + Number(Boolean(env.OLT2_USERNAME && env.OLT2_PASSWORD)),
    oltDownCustomers: olt.down,
    oltLastSyncAt: olt.lastSyncedAt || '-',
    trustProxy: env.TRUST_PROXY,
    publicPaymentProofs: true,
  };
}
