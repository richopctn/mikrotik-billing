import {
  $, api, closeModal, confirmDialog, escapeHtml, fmtDate, fmtMoney, icon,
  openContentModal, openForm, renderTable, showToast, toLocalInput,
} from './core.js?v=20261128u';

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

const manualPaymentForm = `
  <div class="manual-payment-form">
    <label>
      <span>Cari pelanggan</span>
      <input id="payment-customer-search" type="search" placeholder="Ketik kode, nama, atau IP pelanggan" autocomplete="off" required />
    </label>
    <div id="payment-customer-results" class="customer-results hidden"></div>
    <input type="hidden" id="payment-customer-id" name="customerId" />
    <label>
      <span>Pelanggan terpilih</span>
      <input id="payment-customer-label" type="text" readonly placeholder="Pilih pelanggan dari hasil pencarian" />
    </label>
    <label>
      <span>Jumlah pembayaran (Rp)</span>
      <input name="amount" type="number" min="1" step="1000" placeholder="150000" required />
    </label>
    <label>
      <span>Metode</span>
      <select name="method">
        <option value="TRANSFER">Transfer bank</option>
        <option value="TUNAI">Tunai</option>
        <option value="MANUAL">Manual</option>
        <option value="LAINNYA">Lainnya</option>
      </select>
    </label>
    <label>
      <span>Nama bank (opsional)</span>
      <input name="bankName" type="text" placeholder="BCA, Mandiri, BRI, ..." />
    </label>
    <label>
      <span>No. referensi (opsional)</span>
      <input name="referenceNo" type="text" placeholder="Nomor transaksi" />
    </label>
    <label>
      <span>Waktu bayar</span>
      <input name="paidAt" type="datetime-local" />
    </label>
    <label>
      <span>Catatan (opsional)</span>
      <textarea name="note" rows="3" placeholder="mis. Bayar tunai di kantor"></textarea>
    </label>
    <div class="form-actions">
      <button type="submit">Simpan &amp; setujui</button>
      <button type="button" id="payment-form-cancel" class="ghost">Batal</button>
    </div>
  </div>
`;

export function paymentForm() {
  openContentModal('Tambah pembayaran manual', manualPaymentForm, '600px');

  const form = $('#modal-form');
  const search = $('#payment-customer-search');
  const results = $('#payment-customer-results');
  const chosenId = $('#payment-customer-id');
  const chosenLabel = $('#payment-customer-label');
  let searchSeq = 0;

  form.elements.paidAt.value = toLocalInput(new Date());

  function selectCustomer(id, label) {
    chosenId.value = String(id);
    chosenLabel.value = label;
    search.value = label;
    results.innerHTML = '';
    results.classList.add('hidden');
  }

  results.addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-customer-id]')
      : null;
    if (!button) return;
    selectCustomer(button.dataset.customerId, button.dataset.customerLabel || '');
  });

  search.addEventListener('input', () => {
    const query = search.value.trim();
    const current = ++searchSeq;
    chosenId.value = '';
    chosenLabel.value = '';
    if (query.length < 2) {
      results.innerHTML = '';
      results.classList.add('hidden');
      return;
    }

    api(`/customers?search=${encodeURIComponent(query)}&limit=20`)
      .then((data) => {
        if (current !== searchSeq) return;
        if (!data.data.length) {
          results.innerHTML = '<p class="muted customer-empty">Pelanggan tidak ditemukan</p>';
          results.classList.remove('hidden');
          return;
        }
        results.innerHTML = data.data.map((customer) => {
          const label = `${customer.code} â€” ${customer.name}`;
          return `<button type="button" class="customer-option" data-customer-id="${escapeHtml(customer.id)}" data-customer-label="${escapeHtml(label)}">
            <strong>${escapeHtml(customer.code)}</strong>
            <small>${escapeHtml(customer.name)} Â· ${escapeHtml(customer.ipAddress)}</small>
          </button>`;
        }).join('');
        results.classList.remove('hidden');
      })
      .catch((error) => showToast(error.message, true));
  });

  $('#payment-form-cancel').addEventListener('click', closeModal);

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!chosenId.value) {
      showToast('Pilih pelanggan dari hasil pencarian terlebih dahulu', true);
      search.focus();
      return;
    }

    const amount = Number(form.elements.amount.value);
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Jumlah pembayaran harus lebih dari 0', true);
      return;
    }

    const payload = {
      customerId: Number(chosenId.value),
      amount,
      method: form.elements.method.value || 'MANUAL',
      bankName: form.elements.bankName.value.trim() || null,
      referenceNo: form.elements.referenceNo.value.trim() || null,
      paidAt: form.elements.paidAt.value || undefined,
      note: form.elements.note.value.trim() || null,
    };

    try {
      const result = await api('/payments/manual', { method: 'POST', body: payload });
      closeModal();
      $('#payment-filter').value = '';
      await loadPayments();
      showToast(
        result.syncError
          ? `Tersimpan & disetujui, tapi sinkron gagal: ${result.syncError}`
          : 'Pembayaran manual disetujui & router tersinkron',
        !!result.syncError,
      );
    } catch (error) {
      showToast(error.message, true);
    }
  };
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
  $('#payment-add').addEventListener('click', paymentForm);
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
