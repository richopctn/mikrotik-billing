import {
  api, fmtDate, fmtMoney, renderStats, renderTable, setWarningBanner,
} from './core.js';

export async function loadDashboard() {
  const [dashboardResult, customersResult] = await Promise.allSettled([
    api('/dashboard'),
    api('/customers?limit=100'),
  ]);
  if (dashboardResult.status === 'rejected') throw dashboardResult.reason;
  const data = dashboardResult.value;

  const cards = [
    { label: 'Total pelanggan', value: data.summary.totalCustomers, icon: 'users', tone: '' },
    { label: 'Aktif', value: data.summary.activeCustomers, icon: 'check', tone: 'green' },
    { label: 'Expired', value: data.summary.expiredCustomers, icon: 'alert', tone: 'red' },
    { label: 'Pending bayar', value: data.summary.pendingPayments, icon: 'card', tone: 'amber' },
    { label: 'Pendapatan bulan ini', value: `Rp ${fmtMoney(data.summary.revenueThisMonth)}`, icon: 'wallet', tone: 'cyan' },
  ];

  renderStats('#stats', cards);

  renderTable('#expiring-table', [
    { key: 'code', label: 'Kode' },
    { key: 'name', label: 'Nama' },
    { key: 'plan', label: 'Paket', render: (row) => row.plan?.name || '-' },
    { key: 'activeUntil', label: 'Aktif s/d', render: (row) => fmtDate(row.activeUntil) },
  ], data.expiringSoon);

  renderTable('#recent-payment-table', [
    { key: 'id', label: 'ID' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'amount', label: 'Jumlah', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'status', label: 'Status', badge: true },
    { key: 'paidAt', label: 'Waktu bayar', render: (row) => fmtDate(row.paidAt) },
  ], data.recentPayments);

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
