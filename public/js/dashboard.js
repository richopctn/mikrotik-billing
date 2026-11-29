import {
  api, fmtDate, fmtMoney, renderStats, renderTable, setWarningBanner, state,
} from './core.js?v=20261129q';

function decorateEmptyState(selector, icon, title, description, section, action) {
  const cell = document.querySelector(`${selector} tbody td`);
  if (!cell || cell.textContent.trim() !== 'Belum ada data') return;
  cell.classList.add('empty-cell');
  cell.innerHTML = `
    <div class="empty-state">
      <span class="empty-state-icon"><svg class="icon"><use href="#i-${icon}"/></svg></span>
      <strong>${title}</strong>
      <p>${description}</p>
      <button class="ghost small" data-goto="${section}"><svg class="icon"><use href="#i-plus"/></svg><span>${action}</span></button>
    </div>`;
  cell.addEventListener('click', (event) => {
    const button = event.target.closest('[data-goto]');
    if (button) document.querySelector(`[data-section="${button.dataset.goto}"]`)?.click();
  });
}

export async function loadDashboard() {
  const dateTarget = document.querySelector('#dashboard-date');
  if (dateTarget) {
    dateTarget.textContent = new Date().toLocaleDateString('id-ID', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
  }

  const [dashboardResult, customersResult] = await Promise.allSettled([
    api('/dashboard'),
    api('/customers?limit=100'),
  ]);
  if (dashboardResult.status === 'rejected') throw dashboardResult.reason;
  const data = dashboardResult.value;

  const greeting = document.querySelector('#dashboard-greeting');
  if (greeting) {
    const hour = new Date().getHours();
    const salam = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
    greeting.textContent = `${salam}, ${state.admin?.username || 'admin'} — berikut ringkasan billing hari ini.`;
  }

  const cards = [
    { label: 'Total pelanggan', value: data.summary.totalCustomers, icon: 'users', tone: '', sub: 'Terdaftar di sistem' },
    { label: 'Aktif', value: data.summary.activeCustomers, icon: 'check', tone: 'green', sub: 'Status aktif saat ini' },
  ];

  renderStats('#stats', cards);

  const expiringCount = document.querySelector('#expiring-count');
  if (expiringCount) expiringCount.textContent = String((data.expiringSoon || []).length);
  const paymentCount = document.querySelector('#payment-count');
  if (paymentCount) paymentCount.textContent = String((data.recentPayments || []).length);

  const customerBadge = document.querySelector('#nav-count-customers');
  if (customerBadge) customerBadge.textContent = String(data.summary.totalCustomers ?? '-');
  const invoiceBadge = document.querySelector('#nav-count-invoices');
  if (invoiceBadge) invoiceBadge.textContent = String(data.summary?.totalCustomers ?? '-');

  renderTable('#expiring-table', [
    { key: 'code', label: 'Kode' },
    { key: 'name', label: 'Nama' },
    { key: 'plan', label: 'Paket', render: (row) => row.plan?.name || '-' },
    { key: 'activeUntil', label: 'Aktif s/d', render: (row) => fmtDate(row.activeUntil) },
  ], data.expiringSoon);
  decorateEmptyState('#expiring-table', 'calendar', 'Tidak ada yang jatuh tempo', 'Tidak ada tagihan yang perlu diperhatikan dalam 7 hari ke depan.', 'customers', 'Lihat pelanggan');

  renderTable('#recent-payment-table', [
    { key: 'id', label: 'ID' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'amount', label: 'Jumlah', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'status', label: 'Status', badge: true },
    { key: 'paidAt', label: 'Waktu bayar', render: (row) => fmtDate(row.paidAt) },
  ], data.recentPayments);
  decorateEmptyState('#recent-payment-table', 'card', 'Belum ada pembayaran', 'Pembayaran terbaru akan muncul di sini setelah dicatat.', 'payments', 'Catat pembayaran');

  const warnings = [];
  (data.routers || []).forEach((router) => {
    if (router.status && router.status !== 'ONLINE') {
      warnings.push(`Router ${router.name}: ${router.status}${router.lastError ? ` · ${router.lastError}` : ''}`);
    }
  });
  if (customersResult.status === 'fulfilled') {
    (customersResult.value?.data || []).forEach((row) => {
      if (row.lastSyncError) warnings.push(`${row.code}: ${row.lastSyncError}`);
    });
  }
  setWarningBanner('#dashboard-warning', 'Perhatian: ada masalah pada router atau sinkronisasi', warnings);
}
