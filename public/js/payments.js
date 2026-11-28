import {
  $, api, confirmDialog, escapeHtml, fmtDate, fmtMoney, icon,
  openContentModal, openForm, renderTable, showToast,
} from './core.js';

const paymentRowsById = new Map();

export function proofUrl(proofPath) {
  const value = String(proofPath ?? '').trim();
  if (!value) return '';
  const uploaded = value.match(/\/uploads\/.+$/);
  if (uploaded) return uploaded[0];
  if (/^uploads\//i.test(value)) return `/${value}`;
  if (/^https?:\/\//i.test(value)) return value;
  return `/uploads/${value.replace(/^\.?\//, '')}`;
}

export function openProof(row) {
  if (!row.proofPath) {
    showToast('Tidak ada bukti bayar', true);
    return;
  }
  const url = proofUrl(row.proofPath);
  const isPdf = /\.pdf($|\?)/i.test(url);
  openContentModal(
    `Bukti pembayaran #${row.id}`,
    `<div class="proof-preview">
       ${isPdf ? '' : `<img src="${escapeHtml(url)}" alt="Bukti pembayaran #${escapeHtml(row.id)}" />`}
       <p class="muted">${escapeHtml(row.proofPath)}</p>
       <a class="ghost proof-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${icon('eye', 'Buka bukti di tab baru')}</a>
     </div>`,
    '720px',
  );
}

export async function loadPayments() {
  const status = $('#payment-filter').value;
  const data = await api(`/payments?status=${encodeURIComponent(status)}&limit=100`);

  const actions = [
    {
      label: 'Bukti',
      icon: 'eye',
      run: (row) => openProof(row),
    },
  ];

  if (status !== 'APPROVED' && status !== 'REJECTED') {
    actions.push({
      label: 'Approve',
      icon: 'check',
      className: 'ok',
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Setujui pembayaran',
          message: `Setujui pembayaran #${row.id}?`,
          confirmLabel: 'Setujui',
        });
        if (!confirmed) return;
        try {
          const result = await api(`/payments/${row.id}/approve`, { method: 'POST' });
          showToast(
            result.syncError ? `Disetujui, tapi sinkron gagal: ${result.syncError}` : 'Disetujui & router tersinkron',
            !!result.syncError,
          );
          await loadPayments();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    });
    actions.push({
      label: 'Tolak',
      icon: 'x',
      className: 'danger',
      run: (row) => {
        openForm(`Tolak pembayaran #${row.id}`, [
          { name: 'reason', label: 'Alasan penolakan', type: 'textarea' },
        ], {}, async (reasonData) => {
          await api(`/payments/${row.id}/reject`, { method: 'POST', body: reasonData });
          await loadPayments();
        });
      },
    });
  }

  renderTable('#payments-table', [
    { key: 'id', label: 'ID' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'amount', label: 'Jumlah', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'method', label: 'Metode' },
    { key: 'status', label: 'Status', badge: true },
    { key: 'paidAt', label: 'Waktu bayar', render: (row) => fmtDate(row.paidAt) },
    {
      key: 'proofPath',
      label: 'Bukti',
      html: (row) => {
        if (!row.proofPath) return '<span class="muted">-</span>';
        const url = proofUrl(row.proofPath);
        if (/\.pdf($|\?)/i.test(url)) {
          return `<button type="button" class="proof-thumb proof-file" data-proof-id="${escapeHtml(row.id)}" title="Lihat bukti">${icon('eye')}<span>PDF</span></button>`;
        }
        return `<button type="button" class="proof-thumb" data-proof-id="${escapeHtml(row.id)}" title="Lihat bukti"><img src="${escapeHtml(url)}" alt="Bukti #${escapeHtml(row.id)}" /></button>`;
      },
    },
  ], data.data, actions);

  paymentRowsById.clear();
  data.data.forEach((row) => paymentRowsById.set(Number(row.id), row));
}

export function initPayments() {
  $('#payment-reload').addEventListener('click', () => {
    loadPayments().catch((error) => showToast(error.message, true));
  });
  $('#payment-filter').addEventListener('change', () => {
    loadPayments().catch((error) => showToast(error.message, true));
  });
  $('#payments-table').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-proof-id]')
      : null;
    if (!button) return;
    const row = paymentRowsById.get(Number(button.dataset.proofId));
    if (row) openProof(row);
  });
}
