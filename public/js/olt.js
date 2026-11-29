import {
  $, api, closeModal, escapeHtml, fmtDate, icon, openContentModal, showToast,
} from './core.js?v=20261129u';
import { focusCustomer } from './customers.js?v=20261129u';

const LEVEL_ICONS = {
  kuat: 'zap',
  bagus: 'check',
  waspada: 'alert',
  lemah: 'alert',
  kritis: 'x',
  'tidak-dibaca': 'activity',
  offline: 'x',
};

const filters = { search: '', level: '', link: '' };
let currentSource = 'utama';
let summary = null;
let searchTimer = null;
let pollingTimer = null;

function fixed(value, digits = 2) {
  if (value === null || value === undefined || value === '') return '-';
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(digits) : '-';
}

function measured(value, unit, digits = 2) {
  const text = fixed(value, digits);
  return text === '-' ? '-' : `${text} ${unit}`;
}

function badge(onu) {
  const level = onu.optical;
  return `<span class="olt-badge ${escapeHtml(level.tone)}">${icon(LEVEL_ICONS[level.level] || 'activity', level.label)}</span>`;
}

function customerLabel(onu) {
  if (onu.customer) {
    const flag = onu.customer.ambiguous ? ' <span class="olt-check">perlu cek</span>' : '';
    const source = onu.linkedManually ? ' <span class="olt-check">manual</span>' : '';
    return `${escapeHtml(onu.customer.code)} · ${escapeHtml(onu.customer.name)}${flag}${source}`;
  }
  return onu.blocked ? 'Ditandai tanpa pelanggan' : '<span class="muted">Belum terhubung</span>';
}

function renderSources() {
  const wrap = $('#olt-source-tabs');
  const sources = summary.sources || [];
  wrap.innerHTML = sources.map((source) => `
    <button type="button" role="tab" data-source="${escapeHtml(source.id)}"
      class="${source.id === currentSource ? 'active' : ''}"
      aria-selected="${source.id === currentSource}"
      ${source.enabled ? '' : 'disabled title="Kredensial OLT belum diisi di server"'}>
      ${icon('signal')}<span>${escapeHtml(source.name)}</span>
    </button>`).join('');

  wrap.querySelectorAll('button[data-source]').forEach((button) => {
    button.addEventListener('click', () => switchSource(button.dataset.source));
  });
}

function resetFilters() {
  filters.search = '';
  filters.level = '';
  filters.link = '';
  $('#olt-search').value = '';
  $('#olt-level-filter').value = '';
  $('#olt-link-filter').value = '';
}

function switchSource(id) {
  if (!id || id === currentSource) {
    loadOlt(true).catch(() => {});
    return;
  }
  currentSource = id;
  resetFilters();
  summary = null;
  $('#olt-list').innerHTML = '<p class="muted">Memuat data ONU…</p>';
  $('#olt-page-info').textContent = '-';
  loadOlt(true).catch(() => {});
}

function renderSummary() {
  const levels = summary.levels || {};
  const weak = Number(levels.lemah || 0) + Number(levels.kritis || 0);
  const unknown = Number(levels['tidak-dibaca'] || 0);
  const items = [
    { label: 'Total ONU', value: summary.total, tone: 'purple', glyph: 'users' },
    { label: 'Online', value: summary.online, tone: 'green', glyph: 'check' },
    { label: 'Offline', value: summary.offline, tone: 'amber', glyph: 'alert' },
    { label: 'Redaman lemah/kritis', value: weak, tone: 'amber', glyph: 'activity' },
    { label: 'Tidak terbaca', value: unknown, tone: 'slate', glyph: 'activity' },
    { label: 'Terhubung pelanggan', value: summary.linked, tone: 'purple', glyph: 'users' },
    { label: 'Port PON', value: summary.ponPorts, tone: 'green', glyph: 'router' },
  ];

  $('#olt-summary').innerHTML = `<div class="customer-summary olt-summary">${items
    .map((item) => `<div class="summary-item"><span class="summary-icon ${item.tone}">${icon(item.glyph)}</span><div><strong>${Number(item.value) || 0}</strong><span>${item.label}</span></div></div>`)
    .join('')}</div>`;
}

function visibleOnus() {
  const search = filters.search.trim().toLowerCase();
  return (summary.onus || []).filter((onu) => {
    if (filters.level && onu.optical.level !== filters.level) return false;
    if (filters.link === 'linked' && !onu.customer) return false;
    if (filters.link === 'unlinked' && onu.customer) return false;
    if (!search) return true;
    const haystack = [
      onu.name, onu.id, onu.mac, onu.pon,
      onu.customer?.code, onu.customer?.name,
    ].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(search);
  });
}

function renderList() {
  if (!summary) return;
  const wrap = $('#olt-list');
  const rows = visibleOnus();
  const sourceName = summary.sourceName || summary.sourceId || '-';
  $('#olt-page-info').textContent = `${rows.length} dari ${summary.total || 0} ONU · ${sourceName} (${summary.source || '-'})`;

  if (!rows.length) {
    wrap.innerHTML = `
      <div class="customer-empty">
        ${icon('search')}
        <strong>Tidak ada ONU yang cocok</strong>
        <p>Coba ubah kata kunci atau filter redaman.</p>
        <button type="button" class="small ghost" id="olt-reset-filter">${icon('refresh')}<span>Reset filter</span></button>
      </div>`;
    $('#olt-reset-filter')?.addEventListener('click', () => {
      resetFilters();
      renderList();
    });
    return;
  }

  wrap.innerHTML = rows.map((onu) => `
    <div class="olt-item" data-onu="${escapeHtml(onu.id)}" role="button" tabindex="0">
      <span class="olt-dot ${escapeHtml(onu.optical.tone)}"></span>
      <div class="olt-main">
        <div class="olt-name">
          <strong>${escapeHtml(onu.name || '-')}</strong>
          <span>${escapeHtml(onu.id)} · ${escapeHtml(onu.mac || '-')}</span>
        </div>
        <div class="olt-meta">
          ${badge(onu)}
          <span class="olt-rx">Rx ${fixed(onu.rxDbm)} dBm</span>
          <span>Tx ${fixed(onu.txDbm)} dBm</span>
          <span>PON ${escapeHtml(onu.pon)}</span>
          <span class="olt-customer">${customerLabel(onu)}</span>
        </div>
      </div>
      <span class="olt-arrow">${icon('chevron-right')}</span>
    </div>`).join('');

  wrap.querySelectorAll('.olt-item').forEach((item) => {
    const onu = summary.onus.find((entry) => entry.id === item.dataset.onu);
    if (!onu) return;
    item.addEventListener('click', () => openDetail(onu));
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openDetail(onu);
      }
    });
  });
}

function render() {
  renderSources();
  renderSummary();
  renderList();
  $('#olt-time').textContent = summary.generatedAt
    ? `Dibaca ${fmtDate(summary.generatedAt)}`
    : '-';
  const badge = $('#nav-count-olt');
  if (badge) {
    const levels = summary.levels || {};
    const weak = Number(levels.lemah || 0) + Number(levels.kritis || 0);
    const unknown = Number(levels['tidak-dibaca'] || 0);
    const total = weak + unknown;
    badge.textContent = String(total);
    badge.classList.toggle('hidden', total === 0);
  }
}

function detailFields(onu) {
  const fields = [
    ['OLT', summary.sourceName || summary.sourceId || '-'],
    ['ID ONU', onu.id],
    ['Port PON', onu.pon],
    ['MAC address', onu.mac],
    ['Status OLT', onu.status],
    ['Daya terima (Rx)', measured(onu.rxDbm, 'dBm')],
    ['Daya kirim (Tx)', measured(onu.txDbm, 'dBm')],
    ['Suhu ONU', measured(onu.temperatureC, '°C', 1)],
    ['Estimasi jarak', onu.distanceM === null ? '-' : `${onu.distanceM} m`],
    ['RTT', `${onu.rtt}`],
    ['Jumlah port', `${onu.ports}`],
    ['Waktu aktif', `${onu.uptimeSeconds} detik`],
    ['Jumlah offline', `${onu.offlineCount}`],
    ['Register terakhir', onu.registerTime || '-'],
    ['Deregister terakhir', onu.deregisterTime || '-'],
    ['Versi', onu.version || '-'],
    ['Chip ID', onu.chipId || '-'],
    ['Pelanggan', onu.customer ? `${onu.customer.code} · ${onu.customer.name}` : '-'],
  ];
  return `<div class="detail-grid">${fields
    .map(([label, value]) => `<span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong>`)
    .join('')}</div>`;
}

function openDetail(onu) {
  const rx = onu.rxDbm;
  const gauge = rx === null ? 3 : Math.max(3, Math.min(100, ((rx + 30) / 25) * 100));
  const options = (summary.customers || [])
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((customer) => `<option value="${customer.id}">${escapeHtml(customer.code)} · ${escapeHtml(customer.name)}</option>`)
    .join('');
  const selected = onu.customer?.id ?? (onu.blocked ? 0 : '');

  openContentModal(
    `ONU · ${onu.name || onu.id}`,
    `<div class="olt-detail-head">
       <div>
         <div class="olt-rx-big">${fixed(rx)} <span>dBm</span></div>
         <p class="muted">Daya redaman yang diterima ${escapeHtml(summary.sourceName || 'OLT')} dari ONU.</p>
       </div>
       ${badge(onu)}
     </div>
     <div class="olt-gauge"><span style="width:${gauge}%"></span></div>
     <div class="customer-extra-detail">
       <h4>Detail ONU</h4>
       <div class="customer-card-detail">${detailFields(onu)}</div>
     </div>
     <div class="olt-link-box">
       <label><span>Hubungkan ke pelanggan</span>
         <select id="olt-link-select">
           <option value="">Pencocokan otomatis</option>
           <option value="0">Jangan hubungkan</option>
           ${options}
         </select>
       </label>
       <p class="muted">Pilihan manual menimpa kecocokan otomatis berdasarkan nama/kode pelanggan. Hubungan disimpan per OLT.</p>
     </div>
     <div class="customer-detail-actions olt-detail-actions">
       ${onu.customer ? `<button type="button" id="olt-open-customer" class="ok">${icon('users', 'Buka pelanggan')}</button>` : ''}
       <button type="button" id="olt-link-save">${icon('check', 'Simpan hubungan')}</button>
       <button type="button" id="olt-link-reset" class="ghost">${icon('refresh', 'Kembali ke otomatis')}</button>
     </div>`,
    '620px',
  );

  const select = $('#olt-link-select');
  if (select) select.value = String(selected);

  $('#olt-open-customer')?.addEventListener('click', () => {
    if (!onu.customer) return;
    closeModal();
    focusCustomer(onu.customer.code);
  });

  $('#olt-link-save')?.addEventListener('click', async () => {
    const value = $('#olt-link-select').value;
    const customerId = value === '' ? null : Number(value);
    try {
      await api('/olt/link', {
        method: 'PUT',
        body: { source: currentSource, onuId: onu.id, customerId },
      });
      closeModal();
      showToast('Hubungan ONU tersimpan');
      await loadOlt(true);
    } catch (error) {
      showToast(error.message, true);
    }
  });

  $('#olt-link-reset')?.addEventListener('click', async () => {
    try {
      await api('/olt/link', {
        method: 'PUT',
        body: { source: currentSource, onuId: onu.id, customerId: null },
      });
      closeModal();
      showToast('Kembali ke pencocokan otomatis');
      await loadOlt(true);
    } catch (error) {
      showToast(error.message, true);
    }
  });
}

export async function loadOlt(force = false) {
  try {
    const params = new URLSearchParams();
    params.set('olt', currentSource);
    if (force) params.set('force', '1');
    const data = await api(`/olt?${params.toString()}`);
    summary = data;
    $('#olt-error').textContent = '';
    render();
    return data;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    $('#olt-error').textContent = message;
    showToast(message, true);
    throw error;
  }
}

export function startOltPolling() {
  stopOltPolling();
  pollingTimer = window.setInterval(() => {
    loadOlt().catch(() => {});
  }, 60_000);
}

export function stopOltPolling() {
  if (pollingTimer !== null) {
    window.clearInterval(pollingTimer);
    pollingTimer = null;
  }
}

export function initOlt() {
  $('#olt-search').addEventListener('input', (event) => {
    filters.search = event.target.value || '';
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(renderList, 180);
  });
  $('#olt-level-filter').addEventListener('change', (event) => {
    filters.level = event.target.value || '';
    renderList();
  });
  $('#olt-link-filter').addEventListener('change', (event) => {
    filters.link = event.target.value || '';
    renderList();
  });
  $('#olt-reload').addEventListener('click', () => loadOlt(true).catch(() => {}));
  window.addEventListener('billing:logout', stopOltPolling);
}

export function oltLastReading() {
  return summary?.generatedAt || null;
}

export { fmtDate };
