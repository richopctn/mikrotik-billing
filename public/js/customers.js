import {
  $, api, confirmDialog, escapeHtml, fmtDate, icon, openForm, statusIcons,
  openContentModal, renderStats, renderTable, setWarningBanner, showToast, state,
} from './core.js';

const STORAGE_KEY = 'billing_customer_filters';
const FILTER_KEYS = ['search', 'status', 'routerId', 'page', 'limit'];

const filters = { search: '', status: '', routerId: '', page: 1, limit: 25 };
const selectedIds = new Set();
const rowsById = new Map();
let searchTimer = null;

const bulkLabels = {
  activate: 'diaktifkan',
  suspend: 'disuspend',
  sync: 'disinkron',
  delete: 'dihapus',
};

function readStoredFilters() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function readUrlFilters() {
  const params = new URLSearchParams(window.location.search);
  const result = {};
  FILTER_KEYS.forEach((key) => {
    if (params.has(key)) result[key] = params.get(key);
  });
  return result;
}

function persistFilters() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
  const url = new URL(window.location.href);
  FILTER_KEYS.forEach((key) => {
    const value = String(filters[key] ?? '');
    const isControl = key === 'page' || key === 'limit';
    if (value || isControl) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  });
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

function applyFiltersToInputs() {
  $('#customer-search').value = filters.search;
  $('#customer-status-filter').value = filters.status;
  $('#customer-router-filter').value = filters.routerId;
  $('#customer-limit').value = String(filters.limit);
}

function updateSelectionUi() {
  const checks = Array.from(document.querySelectorAll('.customer-check'));
  const selectAll = $('#customers-select-all');
  const checkedCount = checks.filter((input) => input.checked).length;
  selectAll.checked = checks.length > 0 && checkedCount === checks.length;
  selectAll.indeterminate = checkedCount > 0 && checkedCount < checks.length;

  const bulk = $('#customer-bulk');
  bulk.classList.toggle('hidden', selectedIds.size === 0);
  $('#customer-bulk-count').textContent = `${selectedIds.size} dipilih`;
  bulk.querySelectorAll('[data-bulk]').forEach((button) => {
    button.disabled = selectedIds.size === 0;
  });
}

function clearSelection() {
  selectedIds.clear();
  updateSelectionUi();
}

async function runBulk(action) {
  const ids = Array.from(selectedIds);
  if (!ids.length) {
    showToast('Pilih pelanggan terlebih dahulu', true);
    return;
  }

  if (action === 'delete' || action === 'suspend') {
    const confirmed = await confirmDialog({
      title: action === 'delete' ? 'Hapus pelanggan terpilih' : 'Suspend pelanggan terpilih',
      message: `${ids.length} pelanggan akan ${bulkLabels[action]}. Lanjutkan?`,
      confirmLabel: action === 'delete' ? 'Hapus' : 'Suspend',
      danger: true,
    });
    if (!confirmed) return;
  }

  try {
    const result = await api('/customers/bulk', {
      method: 'POST',
      body: { ids, action },
    });
    const succeeded = Number(result?.succeeded ?? 0);
    const failed = Number(result?.failed ?? 0);
    if (failed > 0) {
      const firstFailure = (result.results || []).find((item) => !item.ok);
      showToast(
        `${succeeded} berhasil · ${failed} gagal${firstFailure?.error ? `: ${firstFailure.error}` : ''}`,
        true,
      );
    } else {
      showToast(`${succeeded} pelanggan berhasil ${bulkLabels[action]}`);
    }
    await loadCustomers();
  } catch (error) {
    showToast(error.message, true);
  }
}

export function customerForm(row) {
  const fields = [
    { name: 'code', label: 'Kode pelanggan', required: true },
    { name: 'name', label: 'Nama', required: true },
    { name: 'phone', label: 'Telepon' },
    { name: 'email', label: 'Email' },
    { name: 'ipAddress', label: 'IP statis', required: true },
    { name: 'macAddress', label: 'MAC address' },
    {
      name: 'routerId',
      label: 'Router',
      type: 'select',
      required: true,
      options: state.routers.map((router) => ({ value: router.id, label: router.name })),
    },
    {
      name: 'planId',
      label: 'Paket',
      type: 'select',
      nullable: true,
      options: [
        { value: '', label: '(tanpa paket)' },
        ...state.plans.map((plan) => ({ value: plan.id, label: plan.name })),
      ],
    },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      options: ['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED'].map((value) => ({
        value,
        label: value,
      })),
    },
    { name: 'notes', label: 'Catatan', type: 'textarea' },
  ];

  const values = {
    ...(row || {}),
    routerId: row?.routerId ?? state.routers[0]?.id ?? '',
    planId: row?.planId ?? '',
    status: row?.status ?? 'PENDING',
  };

  openForm(row ? `Edit pelanggan ${escapeHtml(row.code)}` : 'Tambah pelanggan', fields, values, async (data) => {
    const payload = {
      ...data,
      routerId: Number(data.routerId),
      planId: data.planId === '' || data.planId === null ? null : Number(data.planId),
    };
    if (row) await api(`/customers/${row.id}`, { method: 'PUT', body: payload });
    else await api('/customers', { method: 'POST', body: payload });
    await loadCustomers();
  });
}

async function showSyncError(row) {
  openContentModal(
    `Sinkron ${escapeHtml(row.code)}`,
    `<p>Gagal menyinkronkan pelanggan ke router.</p>
     <pre class="detail-block">${escapeHtml(row.lastSyncError)}</pre>`,
    '620px',
  );
}

export async function loadCustomers() {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.status) params.set('status', filters.status);
  if (filters.routerId) params.set('routerId', filters.routerId);
  params.set('page', String(filters.page));
  params.set('limit', String(filters.limit));

  const [data, stats] = await Promise.all([
    api(`/customers?${params.toString()}`),
    api('/customers/stats'),
  ]);

  renderStats('#customer-stats', [
    { label: 'Total pelanggan', value: stats.total, icon: 'users', tone: '' },
    { label: 'Active', value: stats.ACTIVE, icon: 'check', tone: 'green' },
    { label: 'Pending', value: stats.PENDING, icon: 'alert', tone: 'amber' },
    { label: 'Suspended', value: stats.SUSPENDED, icon: 'lock', tone: 'red' },
    { label: 'Expired', value: stats.EXPIRED, icon: 'calendar', tone: 'cyan' },
  ]);

  const rows = data.data.map((row, index) => ({
    ...row,
    no: (data.page - 1) * data.limit + index + 1,
  }));

  rowsById.clear();
  rows.forEach((row) => rowsById.set(Number(row.id), row));

  renderTable('#customers-table', [
    {
      key: 'select',
      html: (row) => `<input type="checkbox" class="customer-check" value="${escapeHtml(row.id)}" aria-label="Pilih ${escapeHtml(row.code)}" />`,
    },
    { key: 'no', label: 'No' },
    {
      key: 'name',
      label: 'Pelanggan',
      html: (row) => `<div class="cell-main">${escapeHtml(row.name)}</div>${row.phone ? `<div class="cell-sub">${escapeHtml(row.phone)}</div>` : ''}`,
    },
    {
      key: 'ipAddress',
      label: 'IP / MAC',
      html: (row) => `<div class="cell-main">${escapeHtml(row.ipAddress)}</div>${row.macAddress ? `<div class="cell-sub">MAC ${escapeHtml(row.macAddress)}</div>` : ''}`,
    },
    { key: 'router', label: 'Router', render: (row) => row.router?.name || '-' },
    { key: 'plan', label: 'Paket', render: (row) => row.plan?.name || '-' },
    {
      key: 'status',
      label: 'Status',
      html: (row) => {
        const badge = `<span class="badge ${escapeHtml(row.status)}">${icon(statusIcons[row.status] || 'activity')}${escapeHtml(row.status || '-')}</span>`;
        return row.lastSyncError
          ? `${badge}<button type="button" class="sync-error-link" data-sync-error="${escapeHtml(row.id)}" title="${escapeHtml(row.lastSyncError)}">${icon('alert')}</button>`
          : badge;
      },
    },
    { key: 'activeUntil', label: 'Aktif s/d', render: (row) => fmtDate(row.activeUntil) },
  ], rows, [
    {
      label: 'Sinkron',
      icon: 'refresh',
      iconOnly: true,
      run: async (row) => {
        try {
          await api(`/customers/${row.id}/sync`, { method: 'POST' });
          showToast('Sinkron berhasil');
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
    {
      label: 'Aktifkan',
      icon: 'check',
      className: 'ok',
      iconOnly: true,
      visible: (row) => row.status !== 'ACTIVE',
      run: async (row) => {
        try {
          await api(`/customers/${row.id}/activate`, { method: 'POST' });
          showToast('Pelanggan diperpanjang & diaktifkan');
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
    {
      label: 'Suspend',
      icon: 'lock',
      className: 'danger',
      iconOnly: true,
      visible: (row) => row.status === 'ACTIVE',
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Suspend pelanggan',
          message: `Nonaktifkan ${escapeHtml(row.code)}?`,
          confirmLabel: 'Suspend',
          danger: true,
        });
        if (!confirmed) return;
        try {
          await api(`/customers/${row.id}/suspend`, { method: 'POST' });
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
    {
      label: 'Edit',
      icon: 'edit',
      iconOnly: true,
      run: (row) => customerForm(row),
    },
    {
      label: 'Hapus',
      icon: 'trash',
      className: 'danger',
      iconOnly: true,
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Hapus pelanggan',
          message: `Hapus pelanggan ${escapeHtml(row.code)}?`,
          confirmLabel: 'Hapus',
          danger: true,
        });
        if (!confirmed) return;
        try {
          await api(`/customers/${row.id}`, { method: 'DELETE' });
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ]);

  const warnings = [];
  (data.data || []).forEach((row) => {
    if (row.lastSyncError) warnings.push(`${row.code}: ${row.lastSyncError}`);
  });
  (state.routers || []).forEach((router) => {
    if (router.status && router.status !== 'ONLINE') {
      warnings.push(`Router ${router.name}: ${router.status}${router.lastError ? ` · ${router.lastError}` : ''}`);
    }
  });
  setWarningBanner('#customer-warning', 'Perhatian: ada masalah pada router atau sinkronisasi', warnings);

  const start = data.total === 0 ? 0 : (data.page - 1) * data.limit + 1;
  const end = Math.min(data.page * data.limit, data.total);
  $('#customer-page-info').textContent =
    `${start}–${end} dari ${data.total} pelanggan · halaman ${data.page}`;
  $('#customer-prev').disabled = data.page <= 1;
  $('#customer-next').disabled = end >= data.total;
  filters.page = data.page;
  persistFilters();
  clearSelection();
}

export function reloadCustomers(resetPage = false) {
  if (resetPage) filters.page = 1;
  loadCustomers().catch((error) => showToast(error.message, true));
}

export function initCustomers() {
  const stored = readStoredFilters();
  const fromUrl = readUrlFilters();
  FILTER_KEYS.forEach((key) => {
    if (fromUrl[key] !== undefined) filters[key] = fromUrl[key];
    else if (stored[key] !== undefined) filters[key] = stored[key];
  });
  filters.page = Math.max(1, Number(filters.page) || 1);
  const allowedLimits = [25, 50, 100];
  filters.limit = allowedLimits.includes(Number(filters.limit)) ? Number(filters.limit) : 25;
  applyFiltersToInputs();
  persistFilters();

  $('#customer-add').addEventListener('click', () => customerForm(null));
  $('#customer-reload').addEventListener('click', () => reloadCustomers());
  $('#customer-search').addEventListener('input', (event) => {
    filters.search = event.target.value.trim();
    filters.page = 1;
    persistFilters();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => reloadCustomers(), 300);
  });
  $('#customer-search').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      clearTimeout(searchTimer);
      reloadCustomers(true);
    }
  });
  ['#customer-status-filter', '#customer-router-filter', '#customer-limit'].forEach((selector) => {
    $(selector).addEventListener('change', (event) => {
      const key = {
        '#customer-status-filter': 'status',
        '#customer-router-filter': 'routerId',
        '#customer-limit': 'limit',
      }[selector];
      filters[key] = event.target.value;
      if (key === 'limit') filters.limit = Number(event.target.value) || 25;
      reloadCustomers(true);
    });
  });
  $('#customer-prev').addEventListener('click', () => {
    if (filters.page > 1) {
      filters.page -= 1;
      reloadCustomers();
    }
  });
  $('#customer-next').addEventListener('click', () => {
    filters.page += 1;
    reloadCustomers();
  });

  $('#customers-table').addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.matches('.customer-check')) return;
    const id = Number(target.value);
    if (target.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    updateSelectionUi();
  });
  $('#customers-table').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-sync-error]')
      : null;
    if (!button) return;
    const row = rowsById.get(Number(button.dataset.syncError));
    if (row) showSyncError(row);
  });
  $('#customers-select-all').addEventListener('change', (event) => {
    document.querySelectorAll('.customer-check').forEach((input) => {
      input.checked = event.target.checked;
      const id = Number(input.value);
      if (event.target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
    });
    updateSelectionUi();
  });
  $('#customer-bulk').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-bulk]')
      : null;
    if (button) runBulk(button.dataset.bulk);
  });
}
