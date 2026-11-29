import {
  $, api, closeModal, fmtDate, fmtMoney, icon, openContentModal, showToast,
} from './core.js?v=20261129p';

/** Nomor WA harus E.164 tanpa tanda +: 0812… / 812… / +62 812… -> 62812… */
export function normalizeWaNumber(value) {
  const digits = String(value || '').replace(/\D/g, '');
  const number = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('62')
      ? digits
      : digits.startsWith('8')
        ? `62${digits}`
        : digits;
  return /^628\d{7,13}$/.test(number) ? number : '';
}

export function billingWhatsappMessage(row, settings = {}) {
  const name = row.customerName || row.name || 'Pelanggan';
  const plan = row.planName || row.plan?.name || '';
  const amount = Number(row.amount || 0);
  const dueDate = row.dueDate || row.activeUntil || null;
  const bank = [
    settings.bankName && `Bank ${settings.bankName}`,
    settings.bankAccount && `No. rekening ${settings.bankAccount}`,
    settings.bankHolder && `a.n. ${settings.bankHolder}`,
  ].filter(Boolean).join(', ');
  const instruction = String(settings.paymentInstructions || '').trim();

  const lines = [
    `Halo ${name},`,
    '',
    'Berikut tagihan layanan WiFi Kaliwarunet:',
    `Kode pelanggan: ${row.code || '-'}`,
  ];
  if (plan) lines.push(`Paket: ${plan}`);
  if (amount > 0) lines.push(`Jumlah: Rp ${fmtMoney(amount)}`);
  if (dueDate) lines.push(`Jatuh tempo: ${fmtDate(dueDate)}`);
  if (bank) lines.push(`Pembayaran: ${bank}`);
  else lines.push('Pembayaran: transfer ke rekening Kaliwarunet yang telah diberikan admin.');
  lines.push('');
  if (instruction) lines.push(instruction);
  lines.push(
    `Setelah transfer, kirim bukti bayar lewat menu Kirim bukti pembayaran di ${location.origin}`,
    '',
    'Terima kasih.',
  );
  return lines.join('\n');
}

export function waHref(phone, message) {
  const number = normalizeWaNumber(phone);
  if (!number) return '';
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

async function getWaSettings() {
  try {
    return await api('/settings');
  } catch {
    return {};
  }
}

function focusWaTarget(popup, href) {
  if (popup) {
    popup.opener = null;
    popup.location.href = href;
    return;
  }
  window.open(href, '_blank', 'noopener,noreferrer');
}

function askPhoneNumber(row, settings) {
  openContentModal(`Nomor WA · ${row.code || row.name || 'pelanggan'}`, `
    <div class="wa-phone-form">
      <p class="muted">Nomor pelanggan belum tersimpan. Isi sekali, lalu tombol WA langsung membuka chat dengan pesan tagihan terisi.</p>
      <label>
        <span>Nomor WhatsApp</span>
        <input id="wa-phone-input" type="tel" inputmode="tel" placeholder="0812xxxxxxx" autocomplete="tel" required />
      </label>
      <div class="form-actions">
        <button type="submit" class="wa-action">${icon('whatsapp', 'Simpan & buka WA')}</button>
        <button type="button" id="wa-phone-cancel" class="ghost">${icon('x', 'Batal')}</button>
      </div>
    </div>`, '460px');

  const form = $('#modal-form');
  const input = $('#wa-phone-input');
  input?.focus();
  $('#wa-phone-cancel')?.addEventListener('click', closeModal);

  form.onsubmit = async (event) => {
    event.preventDefault();
    const raw = input?.value?.trim() || '';
    const number = normalizeWaNumber(raw);
    if (!number) {
      showToast('Nomor WhatsApp tidak valid', true);
      input?.focus();
      return;
    }

    const popup = window.open('', '_blank');
    if (popup) popup.opener = null;
    try {
      await api(`/customers/${row.id}/phone`, { method: 'PUT', body: { phone: number } });
      row.phone = number;
      const detail = settings || await getWaSettings();
      focusWaTarget(popup, waHref(number, billingWhatsappMessage(row, detail)));
      closeModal();
      showToast('Nomor tersimpan, chat WA dibuka');
    } catch (error) {
      popup?.close();
      showToast(error.message, true);
    }
  };
}

export async function openBillingWhatsApp(row, settings) {
  const number = normalizeWaNumber(row.phone);
  if (!number) {
    askPhoneNumber(row, settings);
    return;
  }
  const popup = window.open('', '_blank');
  const detail = settings || await getWaSettings();
  focusWaTarget(popup, waHref(number, billingWhatsappMessage(row, detail)));
}
