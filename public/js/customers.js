import {
  $, api, closeModal, confirmDialog, escapeHtml, fmtDate, icon, openForm,
  statusIcons, openContentModal, setWarningBanner, showToast, state,
} from './core.js?v=20261129u';
import {
  customerTrafficSection, renderCustomerTrafficIntoForm,
} from './traffic-detail.js?v=20261129u';
import { openBillingWhatsApp } from './whatsapp.js?v=20261129u';

const STORAGE_KEY = 'billing_customer_filters';
const FILTER_KEYS = ['search', 'status', 'routerId', 'page', 'limit'];

const filters = { search: '', status: '', routerId: '', page: 1, limit: 25 };
const selectedIds = new Set();
const trafficById = new Map();
let searchTimer = null;
let customerPollTimer = null;
let trafficRefreshTimer = null;
let trafficRequestActive = false;
let trafficLoaded = false;

const bulkLabels = {
  activate: 'diaktifkan',
  suspend: 'ditangguhkan',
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
  const checkedCount = checks.filter((input) => input.checked).length;
  document.querySelectorAll('[data-customer-select-all]').forEach((selectAll) => {
    selectAll.checked = checks.length > 0 && checkedCount === checks.length;
    selectAll.indeterminate = checkedCount > 0 && checkedCount < checks.length;
  });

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
      title: action === 'delete' ? 'Hapus pelanggan terpilih' : 'Tangguhkan pelanggan terpilih',
      message: `${ids.length} pelanggan akan ${bulkLabels[action]}. Lanjutkan?`,
      confirmLabel: action === 'delete' ? 'Hapus' : 'Tangguhkan',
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

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
}

function fmtShortTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function needsAttention(row) {
  return (row.status && row.status !== 'ACTIVE')
    || Boolean(row.lastSyncError)
    || row.connection?.state === 'DOWN';
}

function renderCustomerSummary(stats) {
  const total = Number(stats.total) || 0;
  const active = Number(stats.ACTIVE) || 0;
  const attention = ['PENDING', 'SUSPENDED', 'EXPIRED'].reduce(
    (sum, status) => sum + (Number(stats[status]) || 0),
    0,
  );
  $('#customer-stats').innerHTML = `
    <div class="customer-summary">
      <div class="summary-item">
        <span class="summary-icon purple">${icon('users')}</span>
        <div><strong>${total}</strong><span>total pelanggan</span></div>
      </div>
      <div class="summary-item">
        <span class="summary-icon green">${icon('check')}</span>
        <div><strong>${active}</strong><span>aktif</span></div>
      </div>
      <div class="summary-item${attention ? ' warn' : ''}">
        <span class="summary-icon amber">${icon('alert')}</span>
        <div><strong>${attention}</strong><span>perlu tindakan</span></div>
      </div>
      <button type="button" class="summary-item summary-link${stats.DOWN ? ' down' : ''}" data-filter-down title="Tampilkan pelanggan yang jalurnya down di OLT">
        <span class="summary-icon red">${icon('router')}</span>
        <div><strong>${Number(stats.DOWN) || 0}</strong><span>jalur down</span></div>
      </button>
    </div>`;
}

function trafficRowFor(row) {
  const live = trafficById.get(Number(row.id));
  if (live) return live;
  return {
    id: Number(row.id),
    code: row.code,
    name: row.name,
    status: row.status,
    planName: row.plan?.name || null,
    ipAddress: row.ipAddress || '',
    routerName: row.router?.name || '',
    downloadBps: 0,
    uploadBps: 0,
    downloadBytes: 0,
    uploadBytes: 0,
    maxDownloadBps: 0,
    maxUploadBps: 0,
    trafficPending: !trafficLoaded,
    trafficMissing: trafficLoaded,
  };
}

async function loadCustomerTraffic() {
  if (trafficRequestActive) return;
  trafficRequestActive = true;
  try {
    const data = await api('/traffic');
    trafficById.clear();
    (data?.routers || []).forEach((router) => {
      (router.customers || []).forEach((item) => {
        trafficById.set(Number(item.id), { ...item, routerName: router.name });
      });
    });
  } catch {
    // Traffic bukan data wajib; popup tetap menampilkan data pelanggan.
  } finally {
    trafficLoaded = true;
    trafficRequestActive = false;
  }
}

function stopTrafficRefresh() {
  if (trafficRefreshTimer) {
    clearInterval(trafficRefreshTimer);
    trafficRefreshTimer = null;
  }
}

function openCustomerDetail(row) {
  stopTrafficRefresh();
  const connection = row.connection || null;
  const connectionText = connection?.state === 'UNKNOWN'
    ? 'Tidak terhubung OLT'
    : `${connection.state === 'DOWN' ? 'DOWN' : 'ONLINE'}${connection.source ? ` · ${connection.source}` : ''}${connection.onuId ? ` · ONU ${connection.onuId}` : ''}`;
  const fields = [
    ['Kode', row.code],
    ['Nama', row.name],
    ['Telepon', row.phone || '-'],
    ['Email', row.email || '-'],
    ['IP statis', row.ipAddress],
    ['MAC address', row.macAddress || '-'],
    ['Router', row.router?.name || '-'],
    ['Paket', row.plan?.name || '-'],
    ['Status', row.status || '-'],
    ['Koneksi OLT', connectionText],
    ['Rx OLT', connection?.rxDbm === null || connection?.rxDbm === undefined ? '-' : `${connection.rxDbm} dBm`],
    ['Aktif s/d', fmtDate(row.activeUntil)],
    ['Sinkron terakhir', fmtDate(row.lastSyncAt)],
    ['Catatan', row.notes || '-'],
  ];
  openContentModal(
    `Pelanggan · ${escapeHtml(row.code)}`,
    `${customerTrafficSection(trafficRowFor(row))}
     <div class="customer-extra-detail">
       <h4>Data pelanggan</h4>
       <div class="customer-card-detail"><div class="detail-grid">${fields
         .map(([label, value]) => `<span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>`)
         .join('')}</div></div>
     </div>
     <div id="customer-detail-actions" class="customer-detail-actions"></div>`,
    '620px',
  );

  getRowActions().forEach((action) => {
    if (action.visible && !action.visible(row)) return;
    const button = document.createElement('button');
    button.type = 'button';
    if (action.className) button.className = action.className;
    button.innerHTML = icon(action.icon || 'check', action.label);
    button.addEventListener('click', () => action.run(row));
    $('#customer-detail-actions').appendChild(button);
  });

  const refresh = async () => {
    const modal = $('#modal');
    if (!modal || modal.classList.contains('hidden') || !$('#customer-traffic-section')) {
      stopTrafficRefresh();
      return;
    }
    await loadCustomerTraffic();
    if (!$('#customer-traffic-section')) {
      stopTrafficRefresh();
      return;
    }
    const fresh = trafficById.get(Number(row.id));
    if (fresh) renderCustomerTrafficIntoForm(fresh);
  };
  refresh();
  trafficRefreshTimer = setInterval(refresh, 5000);
}

function renderCustomerList(rows) {
  const wrap = $('#customer-list');
  wrap.innerHTML = '';

  if (!rows.length) {
    wrap.innerHTML = `
      <div class="customer-empty">
        ${icon('users')}
        <strong>Belum ada pelanggan yang cocok</strong>
        <p>Coba ubah kata kunci, status, atau router.</p>
        <button type="button" class="small ghost" data-reset-filters>${icon('refresh')}<span>Reset filter</span></button>
      </div>`;
    return;
  }

  rows.forEach((row) => {
    const item = document.createElement('div');
    item.className = 'customer-list-item';
    item.dataset.status = String(row.status || '');
    item.dataset.connection = String(row.connection?.state || '');
    item.dataset.id = String(row.id);

    const connection = row.connection || null;
    const lineDown = connection?.state === 'DOWN';
    const badge = lineDown
      ? `<span class="badge DOWN" title="Jalur putus di ${escapeHtml(connection.source || 'OLT')} · ONU ${escapeHtml(connection.onuId || '-')}">${icon('alert')}DOWN</span>`
      : `<span class="badge ${escapeHtml(row.status || '')}">${icon(statusIcons[row.status] || 'activity')}${escapeHtml(row.status || '-')}</span>`;
    const syncButton = row.lastSyncError
      ? `<button type="button" class="sync-error-link" data-sync-error="${escapeHtml(row.id)}" title="${escapeHtml(row.lastSyncError)}">${icon('alert')}</button>`
      : '';
    const chips = [
      row.ipAddress ? `<span class="customer-chip ip">${escapeHtml(row.ipAddress)}</span>` : '',
      row.router?.name ? `<span class="customer-chip">${icon('router')}${escapeHtml(row.router.name)}</span>` : '',
      row.plan?.name ? `<span class="customer-chip">${icon('box')}${escapeHtml(row.plan.name)}</span>` : '',
      row.macAddress ? `<span class="customer-chip">MAC ${escapeHtml(row.macAddress)}</span>` : '',
      lineDown ? `<span class="customer-chip" title="Status tagihan tidak diubah">Tagihan: ${escapeHtml(row.status || '-')}</span>` : '',
    ].filter(Boolean).join('');
    const syncLabel = row.lastSyncError
      ? 'Sinkron gagal'
      : row.lastSyncAt
        ? `Sinkron ${fmtShortTime(row.lastSyncAt)}`
        : 'Belum disinkron';

    item.innerHTML = `
      <input type="checkbox" class="customer-check" value="${escapeHtml(row.id)}" aria-label="Pilih ${escapeHtml(row.code)}" />
      <span class="customer-avatar">${escapeHtml(initials(row.name))}</span>
      <div class="customer-list-main">
        <div class="customer-list-name">
          <strong>${escapeHtml(row.name)}</strong>
          <span>${escapeHtml(row.code)}${row.phone ? ` · ${escapeHtml(row.phone)}` : ''}</span>
        </div>
        <div class="customer-list-meta">${chips}<span>${escapeHtml(syncLabel)}</span></div>
      </div>
      <div class="customer-list-side">${badge}${syncButton}${icon('chevron-right')}</div>`;

    item.querySelector('.customer-check').checked = selectedIds.has(Number(row.id));

    const syncErrorButton = item.querySelector('[data-sync-error]');
    if (syncErrorButton) {
      syncErrorButton.addEventListener('click', (event) => {
        event.stopPropagation();
        showSyncError(row);
      });
    }

    item.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('input, button, a, label')) return;
      openCustomerDetail(row);
    });

    wrap.appendChild(item);
  });
}

function getRowActions() {
  return [
    {
      label: 'Tagih via WhatsApp',
      icon: 'whatsapp',
      className: 'wa',
      iconOnly: true,
      run: (row) => {
        closeModal();
        return openBillingWhatsApp(row);
      },
    },
    {
      label: 'Sinkron',
      icon: 'refresh',
      iconOnly: true,
      run: async (row) => {
        try {
          await api(`/customers/${row.id}/sync`, { method: 'POST' });
          showToast('Sinkron berhasil');
          closeModal();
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
          closeModal();
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
    {
      label: 'Tangguhkan',
      icon: 'lock',
      className: 'danger',
      iconOnly: true,
      visible: (row) => row.status === 'ACTIVE',
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Tangguhkan pelanggan',
          message: `Nonaktifkan ${escapeHtml(row.code)}?`,
          confirmLabel: 'Tangguhkan',
          danger: true,
        });
        if (!confirmed) return;
        try {
          await api(`/customers/${row.id}/suspend`, { method: 'POST' });
          closeModal();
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
          closeModal();
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ];
}

export async function loadCustomers() {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.status === 'DOWN') params.set('connection', 'DOWN');
  else if (filters.status) params.set('status', filters.status);
  if (filters.routerId) params.set('routerId', filters.routerId);
  params.set('page', String(filters.page));
  params.set('limit', String(filters.limit));

  const [data, stats] = await Promise.all([
    api(`/customers?${params.toString()}`),
    api('/customers/stats'),
  ]);

  renderCustomerSummary(stats);

  const rows = data.data.map((row, index) => ({
    ...row,
    no: (data.page - 1) * data.limit + index + 1,
  }));
  rows.sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.no - b.no);

  renderCustomerList(rows);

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

/** Segarkan badge jalur DOWN tanpa mengganggu pilihan/checkbox yang sedang dipakai. */
export function startCustomerPolling() {
  stopCustomerPolling();
  customerPollTimer = setInterval(() => {
    if (selectedIds.size) return;
    const modal = document.querySelector('#modal');
    if (modal && !modal.classList.contains('hidden')) return;
    loadCustomers().catch(() => {});
  }, 30_000);
}

export function stopCustomerPolling() {
  if (customerPollTimer) clearInterval(customerPollTimer);
  customerPollTimer = null;
}

/** Dipakai menu OLT: arahkan daftar pelanggan ke kode tertentu lalu buka menunya. */
export function focusCustomer(code) {
  filters.search = String(code || '');
  filters.status = '';
  filters.routerId = '';
  filters.page = 1;
  applyFiltersToInputs();
  persistFilters();
  document.querySelector('nav button[data-section="customers"]')?.click();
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
  $('#customer-stats').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-filter-down]')
      : null;
    if (!button) return;
    filters.status = filters.status === 'DOWN' ? '' : 'DOWN';
    filters.page = 1;
    applyFiltersToInputs();
    persistFilters();
    reloadCustomers(true);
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

  const handleCheck = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.matches('.customer-check')) return;
    const id = Number(target.value);
    if (target.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    updateSelectionUi();
  };
  $('#customer-list').addEventListener('change', handleCheck);

  $('#customer-list').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-reset-filters]')
      : null;
    if (!button) return;
    filters.search = '';
    filters.status = '';
    filters.routerId = '';
    filters.page = 1;
    applyFiltersToInputs();
    reloadCustomers();
  });

  const handleSelectAll = (event) => {
    document.querySelectorAll('.customer-check').forEach((input) => {
      input.checked = event.target.checked;
      const id = Number(input.value);
      if (event.target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
    });
    updateSelectionUi();
  };
  document.querySelectorAll('[data-customer-select-all]').forEach((input) => {
    input.addEventListener('change', handleSelectAll);
  });

  $('#customer-bulk').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-bulk]')
      : null;
    if (button) runBulk(button.dataset.bulk);
  });

  window.addEventListener('billing:logout', stopTrafficRefresh);
}
