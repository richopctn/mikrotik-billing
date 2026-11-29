import {
  $, api, confirmDialog, escapeHtml, fmtDate, icon, openForm, statusIcons,
  openContentModal, renderTable, setWarningBanner, showToast, state,
} from './core.js?v=20261129o';
import {
  customerTrafficSection, renderCustomerTrafficIntoForm,
} from './traffic-detail.js?v=20261129o';
import { openBillingWhatsApp } from './whatsapp.js?v=20261129o';

const STORAGE_KEY = 'billing_customer_filters';
const VIEW_KEY = 'billing_customer_view';
const FILTER_KEYS = ['search', 'status', 'routerId', 'page', 'limit'];

const filters = { search: '', status: '', routerId: '', page: 1, limit: 25 };
const selectedIds = new Set();
const rowsById = new Map();
const trafficById = new Map();
let searchTimer = null;
let trafficRefreshTimer = null;
let trafficRequestActive = false;
let trafficLoaded = false;
let viewMode = localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards';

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
  return (row.status && row.status !== 'ACTIVE') || Boolean(row.lastSyncError);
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
    ['Aktif s/d', fmtDate(row.activeUntil)],
    ['Sinkron terakhir', fmtDate(row.lastSyncAt)],
    ['Catatan', row.notes || '-'],
  ];
  openContentModal(
    `Traffic pelanggan · ${escapeHtml(row.code)}`,
    `${customerTrafficSection(trafficRowFor(row))}
     <div class="customer-extra-detail">
       <h4>Data pelanggan</h4>
       <div class="customer-card-detail"><div class="detail-grid">${fields
         .map(([label, value]) => `<span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>`)
         .join('')}</div></div>
     </div>`,
    '620px',
  );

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

function renderCustomerCards(rows, actions) {
  const wrap = $('#customer-cards');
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
    const card = document.createElement('article');
    card.className = 'customer-card';
    card.dataset.status = String(row.status || '');
    card.dataset.id = String(row.id);

    const badge = `<span class="badge ${escapeHtml(row.status || '')}">${icon(statusIcons[row.status] || 'activity')}${escapeHtml(row.status || '-')}</span>`;
    const syncButton = row.lastSyncError
      ? `<button type="button" class="sync-error-link" data-sync-error="${escapeHtml(row.id)}" title="${escapeHtml(row.lastSyncError)}">${icon('alert')}</button>`
      : '';

    const chips = [
      row.ipAddress ? `<span class="customer-chip ip">${escapeHtml(row.ipAddress)}</span>` : '',
      row.router?.name ? `<span class="customer-chip">${icon('router')}${escapeHtml(row.router.name)}</span>` : '',
      row.plan?.name ? `<span class="customer-chip">${icon('box')}${escapeHtml(row.plan.name)}</span>` : '',
      row.macAddress ? `<span class="customer-chip">MAC ${escapeHtml(row.macAddress)}</span>` : '',
      row.activeUntil ? `<span class="customer-chip">s/d ${escapeHtml(fmtDate(row.activeUntil))}</span>` : '',
    ].filter(Boolean).join('');
    const queueLabel = row.queueName
      ? `Queue ${escapeHtml(row.queueName)}`
      : row.addressListId
        ? `List ${escapeHtml(row.addressListId)}`
        : '';
    const syncLabel = row.lastSyncError
      ? 'Sinkron gagal'
      : row.lastSyncAt
        ? `Sinkron ${fmtShortTime(row.lastSyncAt)}`
        : 'Belum disinkron';

    card.innerHTML = `
      <div class="customer-card-head">
        <input type="checkbox" class="customer-check" value="${escapeHtml(row.id)}" aria-label="Pilih ${escapeHtml(row.code)}" />
        <div class="customer-avatar">${escapeHtml(initials(row.name))}</div>
        <div class="customer-card-name">
          <strong>${escapeHtml(row.name)}</strong>
          <span>${escapeHtml(row.code)}${row.phone ? ` · ${escapeHtml(row.phone)}` : ''}</span>
        </div>
        <div class="customer-card-status">${badge}${syncButton}</div>
      </div>
      <div class="customer-card-chips">${chips}</div>
      <div class="customer-card-foot">
        <span>${syncLabel}</span>
        ${queueLabel ? `<span>${queueLabel}</span>` : ''}
      </div>
      <div class="customer-card-actions"></div>`;

    const checkbox = card.querySelector('.customer-check');
    checkbox.checked = selectedIds.has(Number(row.id));

    const syncErrorButton = card.querySelector('[data-sync-error]');
    if (syncErrorButton) {
      syncErrorButton.addEventListener('click', (event) => {
        event.stopPropagation();
        showSyncError(row);
      });
    }

    const actionWrap = card.querySelector('.customer-card-actions');
    actions.forEach((action) => {
      if (action.visible && !action.visible(row)) return;
      const button = document.createElement('button');
      button.type = 'button';
      if (action.className) button.className = action.className;
      button.innerHTML = action.iconOnly
        ? icon(action.icon || 'check')
        : icon(action.icon || 'check', action.label);
      if (action.iconOnly) {
        button.title = action.label;
        button.setAttribute('aria-label', action.label);
        button.classList.add('icon-only');
      }
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        action.run(row);
      });
      actionWrap.appendChild(button);
    });

    card.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('input, button, a, label')) return;
      openCustomerDetail(row);
    });

    wrap.appendChild(card);
  });
}

function applyViewMode() {
  const cards = viewMode !== 'table';
  $('#customer-cards-wrap').classList.toggle('hidden', !cards);
  $('#customer-table-wrap').classList.toggle('hidden', cards);
  $('#customer-view-cards').classList.toggle('active', cards);
  $('#customer-view-table').classList.toggle('active', !cards);
  const tableLabel = $('#customer-view-table span');
  if (tableLabel) tableLabel.textContent = window.innerWidth <= 1340 ? 'Daftar' : 'Tabel';
}

function getRowActions() {
  return [
    {
      label: 'Tagih via WhatsApp',
      icon: 'whatsapp',
      className: 'wa',
      iconOnly: true,
      run: (row) => openBillingWhatsApp(row),
    },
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
  ];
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

  renderCustomerSummary(stats);

  const rows = data.data.map((row, index) => ({
    ...row,
    no: (data.page - 1) * data.limit + index + 1,
  }));
  rows.sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.no - b.no);

  rowsById.clear();
  rows.forEach((row) => rowsById.set(Number(row.id), row));

  const actions = getRowActions();

  // Tampilan kartu adalah default; tabel tetap tersedia lewat toggle.
  renderCustomerCards(rows, actions);
  applyViewMode();

  renderTable('#customers-table', [
    {
      key: 'select',
      label: 'Pilih',
      html: (row) => `<input type="checkbox" class="customer-check" value="${escapeHtml(row.id)}" aria-label="Pilih ${escapeHtml(row.code)}" />`,
    },
    { key: 'no', label: 'No' },
    {
      key: 'name',
      label: 'Pelanggan',
      html: (row) => `<span class="table-avatar">${escapeHtml(initials(row.name))}</span><div style="display:inline-block;vertical-align:middle"><div class="cell-main">${escapeHtml(row.name)}</div><div class="cell-sub">${escapeHtml(row.code)}${row.phone ? ` · ${escapeHtml(row.phone)}` : ''}</div></div>`,
    },
    {
      key: 'ipAddress',
      label: 'IP / MAC',
      html: (row) => `<div class="cell-main"><span class="customer-card-ip">${escapeHtml(row.ipAddress)}</span></div>${row.macAddress ? `<div class="cell-sub">MAC ${escapeHtml(row.macAddress)}</div>` : ''}`,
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
  ], rows, actions);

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
  applyViewMode();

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

  const handleCheck = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.matches('.customer-check')) return;
    const id = Number(target.value);
    if (target.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    updateSelectionUi();
  };
  ['#customers-table', '#customer-cards'].forEach((selector) => {
    $(selector).addEventListener('change', handleCheck);
  });

  $('#customers-table').addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const syncButton = target.closest('[data-sync-error]');
    if (syncButton) {
      const row = rowsById.get(Number(syncButton.dataset.syncError));
      if (row) showSyncError(row);
      return;
    }
    if (target.closest('input, button, a, label')) return;
    const tableRow = target.closest('tr[data-id]');
    if (!tableRow) return;
    const row = rowsById.get(Number(tableRow.dataset.id));
    if (row) openCustomerDetail(row);
  });

  $('#customer-cards').addEventListener('click', (event) => {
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

  $('#customer-view-cards').addEventListener('click', () => {
    viewMode = 'cards';
    localStorage.setItem(VIEW_KEY, viewMode);
    applyViewMode();
  });
  $('#customer-view-table').addEventListener('click', () => {
    viewMode = 'table';
    localStorage.setItem(VIEW_KEY, viewMode);
    applyViewMode();
  });
  window.addEventListener('resize', applyViewMode);
  $('#customer-bulk').addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-bulk]')
      : null;
    if (button) runBulk(button.dataset.bulk);
  });

  window.addEventListener('billing:logout', stopTrafficRefresh);
}
