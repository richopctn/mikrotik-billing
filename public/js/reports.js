import {
  $, api, escapeHtml, fmtDate, fmtMoney, renderStats, renderTable, showToast, state,
} from './core.js?v=20261129h';

const pad = (value) => String(value).padStart(2, '0');
const isoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

function currentMonth() {
  const now = new Date();
  return {
    from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
}

function query() {
  const params = new URLSearchParams({
    from: $('#report-from').value,
    to: $('#report-to').value,
  });
  return params.toString();
}

function renderChart(rows) {
  const target = $('#report-chart');
  if (!rows.length) {
    target.innerHTML = '<p class="muted">Tidak ada pembayaran disetujui pada rentang ini.</p>';
    return;
  }
  const max = Math.max(...rows.map((row) => Number(row.total || 0)), 1);
  target.innerHTML = rows
    .map((row) => {
      const width = Math.max((Number(row.total) / max) * 100, 2);
      return `
        <div class="chart-row">
          <span class="chart-label">${escapeHtml(row.date)}</span>
          <div class="chart-track"><div class="chart-bar" style="width:${width.toFixed(1)}%"></div></div>
          <strong>Rp ${escapeHtml(fmtMoney(row.total))}</strong>
        </div>`;
    })
    .join('');
}

export async function loadReport() {
  const data = await api(`/reports?${query()}`);

  renderStats('#report-stats', [
    { label: 'Pendapatan disetujui', value: `Rp ${fmtMoney(data.totalApproved)}`, icon: 'wallet', tone: 'green' },
    { label: 'Transaksi lunas', value: data.approvedCount, icon: 'check', tone: 'cyan' },
    { label: 'Menunggu verifikasi', value: data.pendingCount, icon: 'alert', tone: 'amber' },
    { label: 'Ditolak', value: data.rejectedCount, icon: 'x', tone: 'red' },
  ]);

  renderChart(data.byDay);

  $('#report-banks').innerHTML = data.byBank.length
    ? data.byBank
        .map((row) => `<span class="bank-chip">${escapeHtml(row.bank)}: <strong>Rp ${escapeHtml(fmtMoney(row.total))}</strong> (${row.count})</span>`)
        .join('')
    : '<span class="muted">Belum ada data bank.</span>';

  renderTable('#report-table', [
    { key: 'date', label: 'Tanggal', render: (row) => fmtDate(row.date) },
    { key: 'code', label: 'Kode' },
    { key: 'customer', label: 'Pelanggan' },
    { key: 'amount', label: 'Jumlah', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'status', label: 'Status', badge: true },
    { key: 'bank', label: 'Bank', render: (row) => row.bank || 'Manual' },
    { key: 'reference', label: 'Referensi', render: (row) => row.reference || '-' },
  ], data.rows);

  renderTable('#report-customers-table', [
    { key: 'code', label: 'Kode' },
    { key: 'name', label: 'Pelanggan' },
    { key: 'count', label: 'Transaksi' },
    { key: 'total', label: 'Total', render: (row) => `Rp ${fmtMoney(row.total)}` },
  ], data.byCustomer);
}

export async function exportReport() {
  try {
    const response = await fetch(`/api/reports/export.csv?${query()}`, {
      headers: state.token ? { Authorization: `Bearer ${state.token}` } : {},
    });
    if (!response.ok) {
      const json = await response.json().catch(() => ({}));
      throw new Error(json.message || 'Gagal mengekspor laporan');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `laporan-keuangan-${$('#report-from').value}-${$('#report-to').value}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('Laporan CSV diunduh');
  } catch (error) {
    showToast(error.message, true);
  }
}

export function initReports() {
  const { from, to } = currentMonth();
  $('#report-from').value = from;
  $('#report-to').value = to;

  $('#report-reload').addEventListener('click', () => {
    loadReport().catch((error) => showToast(error.message, true));
  });
  $('#report-from').addEventListener('change', () => {
    loadReport().catch((error) => showToast(error.message, true));
  });
  $('#report-to').addEventListener('change', () => {
    loadReport().catch((error) => showToast(error.message, true));
  });
  $('#report-export').addEventListener('click', exportReport);
}
