import {
  $, api, escapeHtml, fmtDate, fmtMoney, icon,
  openContentModal, renderStats, renderTable, showToast,
} from './core.js?v=20261129q';
import { openBillingWhatsApp } from './whatsapp.js?v=20261129q';

const INVOICE_STATUS = {
  LUNAS: 'LUNAS',
  JATUH_TEMPO: 'JATUH TEMPO',
  BELUM_BAYAR: 'BELUM BAYAR',
  TANPA_PAKET: 'TANPA PAKET',
};

function invoiceNumber(row, settings) {
  const prefix = String(settings?.invoicePrefix || 'INV').toUpperCase();
  const year = new Date(row.dueDate || Date.now()).getFullYear();
  return `${prefix}-${year}-${String(row.id).padStart(5, '0')}`;
}

function invoiceHtml(row, settings) {
  const bankLines = [
    settings.bankName && `Bank: ${settings.bankName}`,
    settings.bankAccount && `No. rekening: ${settings.bankAccount}`,
    settings.bankHolder && `Atas nama: ${settings.bankHolder}`,
  ].filter(Boolean);

  return `
    <div class="print-area">
      <div class="invoice-head">
        <div class="invoice-brand">
          <img src="/kaliwarunet-logo.svg" alt="Kaliwarunet" />
          <div>
            <strong>${escapeHtml(settings.ispName || 'Kaliwarunet')}</strong>
            <p class="muted">${escapeHtml(settings.ispAddress || 'Alamat belum diisi')}</p>
            <p class="muted">${escapeHtml(settings.ispPhone || 'Telepon belum diisi')}</p>
          </div>
        </div>
        <div class="invoice-title">
          <h3>TAGIHAN / INVOICE</h3>
          <strong>${escapeHtml(invoiceNumber(row, settings))}</strong>
        </div>
      </div>
      <div class="invoice-meta">
        <div><span>Ditagihkan kepada</span><strong>${escapeHtml(row.customerName)}</strong><p>${escapeHtml(row.code)} · ${escapeHtml(row.ipAddress)}</p><p>${escapeHtml(row.phone || '-')}</p></div>
        <div><span>Status</span><strong>${escapeHtml(INVOICE_STATUS[row.status] || row.status)}</strong><p>Jatuh tempo: ${escapeHtml(fmtDate(row.dueDate))}</p></div>
      </div>
      <table class="invoice-table">
        <thead><tr><th>Keterangan</th><th>Periode</th><th>Jumlah</th></tr></thead>
        <tbody>
          <tr>
            <td><strong>${escapeHtml(row.planName || 'Paket tidak ditentukan')}</strong><br /><span class="muted">Layanan internet static IP</span></td>
            <td>${escapeHtml(fmtDate(row.periodStart))} s.d. ${escapeHtml(fmtDate(row.periodEnd || row.dueDate))}</td>
            <td><strong>Rp ${escapeHtml(fmtMoney(row.amount))}</strong></td>
          </tr>
        </tbody>
        <tfoot><tr><td colspan="2">Total tagihan</td><td><strong>Rp ${escapeHtml(fmtMoney(row.amount))}</strong></td></tr></tfoot>
      </table>
      <div class="invoice-pay">
        <strong>Cara pembayaran</strong>
        ${bankLines.length ? `<p>${bankLines.map(escapeHtml).join('<br />')}</p>` : '<p class="muted">Nomor rekening belum diatur di Pengaturan aplikasi.</p>'}
        <p>${escapeHtml(settings.paymentInstructions || '')}</p>
      </div>
      <p class="invoice-footer">${escapeHtml(settings.invoiceFooter || '')}</p>
    </div>
    <div class="form-actions no-print">
      <button type="button" id="invoice-print">${icon('printer', 'Cetak / simpan PDF')}</button>
      <button type="button" id="invoice-wa" class="wa-action">${icon('whatsapp', 'Tagih via WhatsApp')}</button>
    </div>`;
}

function openInvoice(row, settings) {
  openContentModal(`Tagihan ${invoiceNumber(row, settings)}`, invoiceHtml(row, settings), '900px');
  const button = $('#invoice-print');
  if (button) button.addEventListener('click', () => window.print());
  const waButton = $('#invoice-wa');
  if (waButton) waButton.addEventListener('click', () => openBillingWhatsApp(row, settings));
}

export async function loadInvoices() {
  const filter = $('#invoice-filter').value;
  const [invoices, settings] = await Promise.all([api('/invoices'), api('/settings')]);
  const visible = filter ? invoices.filter((row) => row.status === filter) : invoices;

  const sum = (status) =>
    invoices.filter((row) => row.status === status).reduce((total, row) => total + Number(row.amount || 0), 0);

  renderStats('#invoice-stats', [
    { label: 'Total tagihan', value: `Rp ${fmtMoney(invoices.reduce((total, row) => total + Number(row.amount || 0), 0))}`, icon: 'wallet', tone: 'cyan' },
    { label: 'Sudah lunas', value: `Rp ${fmtMoney(sum('LUNAS'))}`, icon: 'check', tone: 'green' },
    { label: 'Jatuh tempo', value: invoices.filter((row) => row.status === 'JATUH_TEMPO').length, icon: 'alert', tone: 'amber' },
    { label: 'Belum bayar', value: invoices.filter((row) => row.status === 'BELUM_BAYAR').length, icon: 'calendar', tone: 'red' },
  ]);

  renderTable('#invoices-table', [
    { key: 'code', label: 'Kode', html: (row) => `<span class="cell-main">${escapeHtml(row.code)}</span><span class="cell-sub">${escapeHtml(row.ipAddress)}</span>` },
    { key: 'customerName', label: 'Pelanggan' },
    { key: 'planName', label: 'Paket', render: (row) => row.planName || '-' },
    { key: 'amount', label: 'Tagihan', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'dueDate', label: 'Jatuh tempo', render: (row) => fmtDate(row.dueDate) },
    { key: 'status', label: 'Status', badge: true, render: (row) => INVOICE_STATUS[row.status] || row.status },
  ], visible, [
    { label: 'Lihat', icon: 'eye', run: (row) => openInvoice(row, settings) },
    { label: 'Buka & cetak', icon: 'printer', className: 'ok', run: (row) => openInvoice(row, settings) },
    {
      label: 'Tagih WA',
      icon: 'whatsapp',
      className: 'wa',
      run: (row) => openBillingWhatsApp(row, settings),
    },
  ]);
}

export function initInvoices() {
  $('#invoice-reload').addEventListener('click', () => {
    loadInvoices().catch((error) => showToast(error.message, true));
  });
  $('#invoice-filter').addEventListener('change', () => {
    loadInvoices().catch((error) => showToast(error.message, true));
  });
}
