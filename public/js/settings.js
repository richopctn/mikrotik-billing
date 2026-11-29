import {
  $, api, escapeHtml, showToast,
} from './core.js?v=20261129i';

const FIELDS = [
  'ispName', 'ispAddress', 'ispPhone', 'bankName', 'bankAccount', 'bankHolder',
  'paymentInstructions', 'invoiceFooter', 'invoicePrefix',
];

const STATUS_LABELS = {
  isolirUrl: 'URL halaman isolir',
  isolationMode: 'Mode isolasi',
  backupEnabled: 'Backup otomatis',
  backupIntervalMinutes: 'Interval backup',
  backupRetention: 'Retensi backup',
  trafficRetentionDays: 'Retensi traffic',
  telegramEnabled: 'Notifikasi Telegram',
  trustProxy: 'Percaya proxy (Cloudflare)',
  publicPaymentProofs: 'Bukti bayar publik',
};

function statusValue(key, value) {
  if (typeof value === 'boolean') return value ? 'Aktif' : 'Nonaktif';
  if (key === 'backupIntervalMinutes') return `${value} menit`;
  if (key === 'trafficRetentionDays') return `${value} hari`;
  if (key === 'backupRetention') return `${value} file`;
  return String(value || '-');
}

export async function loadSettings() {
  const [settings, status] = await Promise.all([api('/settings'), api('/settings/status')]);

  FIELDS.forEach((key) => {
    const input = $(`#settings-form [name="${key}"]`);
    if (input) input.value = settings[key] ?? '';
  });

  $('#settings-status').innerHTML = Object.entries(status)
    .map(([key, value]) => `
      <div class="status-item">
        <span>${escapeHtml(STATUS_LABELS[key] || key)}</span>
        <strong>${escapeHtml(statusValue(key, value))}</strong>
      </div>`)
    .join('');
}

export function initSettings() {
  $('#settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(FIELDS.map((key) => [key, String(form.get(key) ?? '')]));
    try {
      await api('/settings', { method: 'PUT', body: payload });
      showToast('Pengaturan aplikasi tersimpan');
      await loadSettings();
    } catch (error) {
      showToast(error.message, true);
    }
  });
}
