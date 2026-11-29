import {
  $, api, escapeHtml, fmtBits, fmtBytes, fmtDate, icon, openContentModal, showToast,
} from './core.js?v=20261129f';

let trafficTimer = null;
let historyTimer = null;
let showAllTop = false;
let showAllInterfaces = false;
let latestRouters = [];
let latestTopCustomers = [];
let selectedTopId = null;
let lastIdleCount = 0;

const IDLE_HIDE_KEY = 'billing_idle_info_hidden';

function readIdleHidden() {
  try {
    return localStorage.getItem(IDLE_HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeIdleHidden(hidden) {
  try {
    if (hidden) localStorage.setItem(IDLE_HIDE_KEY, '1');
    else localStorage.removeItem(IDLE_HIDE_KEY);
  } catch {
    // Privasi browser bisa memblokir localStorage; toggle tetap jalan untuk sesi ini.
  }
}

let idleInfoHidden = readIdleHidden();

const MEDALS = ['🥇', '🥈', '🥉'];
const MEDAL_TONES = ['gold', 'silver', 'bronze'];

function rateInfo(bps, maxBps) {
  const value = Math.max(0, Number(bps) || 0);
  const limit = Math.max(0, Number(maxBps) || 0);
  return {
    value,
    percent: limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : null,
  };
}

function statusBadge(status) {
  const value = String(status || '-').toUpperCase();
  const className = value.replace(/[^A-Z]/g, '').slice(0, 20) || 'OFFLINE';
  return `<span class="badge ${escapeHtml(className)}">${escapeHtml(value)}</span>`;
}

function rankBadge(index) {
  const medal = MEDALS[index] || `#${index + 1}`;
  const tone = MEDAL_TONES[index] || 'plain';
  return `<span class="top-rank ${tone}" aria-hidden="true">${medal}</span>`;
}

function metaChips(row) {
  return [
    row.code ? `<span class="top-chip">${escapeHtml(row.code)}</span>` : '',
    row.planName ? `<span class="top-chip">${escapeHtml(row.planName)}</span>` : '',
    row.ipAddress ? `<span class="top-chip mono">${escapeHtml(row.ipAddress)}</span>` : '',
    row.routerName ? `<span class="top-chip">${escapeHtml(row.routerName)}</span>` : '',
  ].filter(Boolean).join('');
}

function rateLine(label, bps, maxBps, direction) {
  const { value, percent } = rateInfo(bps, maxBps);
  const hot = percent !== null && percent >= 80 ? ' hot' : '';
  const detail = percent === null ? fmtBits(value) : `${fmtBits(value)} · ${percent}%`;
  return `<div class="top-rate">
    <div class="top-rate-head"><span>${label}</span><strong>${escapeHtml(detail)}</strong></div>
    <div class="top-meter ${direction}${hot}"><i style="width:${percent ?? 0}%"></i></div>
  </div>`;
}

function rateCells(row) {
  return `<div class="top-rates">
    ${rateLine('↓ Download', row.downloadBps, row.maxDownloadBps, 'down')}
    ${rateLine('↑ Upload', row.uploadBps, row.maxUploadBps, 'up')}
  </div>`;
}

function headlineMarkup(summary) {
  return `
    <span class="headline-item down"><svg class="icon"><use href="#i-download"/></svg><strong>${escapeHtml(fmtBits(summary.rxBps))}</strong><span>Uplink ↓</span></span>
    <span class="headline-item up"><svg class="icon"><use href="#i-upload"/></svg><strong>${escapeHtml(fmtBits(summary.txBps))}</strong><span>Uplink ↑</span></span>
    <span class="headline-item users"><svg class="icon"><use href="#i-users"/></svg><strong>${Number(summary.activeCustomers) || 0}</strong><span>pelanggan bertraffic</span></span>
    <span class="headline-item idle"><svg class="icon"><use href="#i-alert"/></svg><strong>${Number(summary.idleCustomers) || 0}</strong><span>tanpa trafik</span></span>
    <span class="headline-item bytes"><svg class="icon"><use href="#i-activity"/></svg><strong>${escapeHtml(fmtBytes(summary.rxBytes + summary.txBytes))}</strong><span>total transfer uplink</span></span>
  `;
}

function renderTrafficHeadline(summary) {
  const markup = headlineMarkup(summary);
  for (const selector of ['#traffic-headline', '#traffic-teaser-stats']) {
    const target = $(selector);
    if (target) target.innerHTML = markup;
  }
}

function applyIdleVisibility() {
  const target = $('#traffic-idle');
  const toggle = $('#traffic-idle-toggle');
  const badge = $('#traffic-idle-toggle-count');
  const hasIdle = lastIdleCount > 0;

  if (target) target.classList.toggle('hidden', idleInfoHidden || !hasIdle);
  if (toggle) {
    toggle.classList.toggle('hidden', !hasIdle || !idleInfoHidden);
    toggle.setAttribute('aria-expanded', String(!idleInfoHidden && hasIdle));
    toggle.title = idleInfoHidden
      ? 'Tampilkan info pelanggan tanpa trafik'
      : 'Sembunyikan info pelanggan tanpa trafik';
  }
  if (badge) {
    badge.textContent = String(lastIdleCount);
    badge.classList.toggle('hidden', !hasIdle);
  }
}

function renderIdleCustomers(data) {
  const target = $('#traffic-idle');
  if (!target) return;
  const rows = (data.routers || [])
    .flatMap((router) => (router.idleCustomers || []).map((row) => ({ ...row, routerName: router.name })));
  lastIdleCount = Number(data.summary?.idleCustomers) || rows.length;
  applyIdleVisibility();

  const navIdle = $('#nav-count-idle');
  if (navIdle) {
    navIdle.textContent = String(lastIdleCount);
    navIdle.classList.toggle('hidden', !lastIdleCount);
  }

  if (!lastIdleCount) {
    target.innerHTML = '';
    return;
  }
  const chips = rows.slice(0, 6).map((row) => `
    <span class="idle-chip">
      <strong>${escapeHtml(row.name)}</strong>
      <span>${escapeHtml(row.code || row.ipAddress || '-')}</span>
      ${row.routerName ? `<span class="idle-chip-router">${escapeHtml(row.routerName)}</span>` : ''}
    </span>`).join('');
  const shown = Math.min(rows.length, 6);
  const more = lastIdleCount > shown
    ? `<span class="idle-more">+${lastIdleCount - shown} lainnya</span>`
    : '';

  target.innerHTML = `
    <button type="button" class="idle-icon" data-idle-hide aria-label="Sembunyikan info pelanggan tanpa trafik" title="Sembunyikan info ini">${icon('alert')}</button>
    <div class="idle-body">
      <strong>${lastIdleCount} pelanggan tanpa trafik</strong>
      <span>Queue aktif tapi 0 bps pada 2 pembacaan beruntun — kemungkinan pelanggan off atau sedang idle.</span>
      <div class="idle-chips">${chips}${more}</div>
    </div>`;
}

function renderNavStatus(summary, offlineCount) {
  const card = $('#nav-status');
  if (!card) return;
  card.classList.toggle('offline', offlineCount > 0);
  const statusText = $('#nav-status-text');
  if (statusText) statusText.textContent = offlineCount ? 'Ada router offline' : 'Sistem monitoring aktif';
  const routerText = `${Number(summary.onlineRouters) || 0}/${Number(summary.totalRouters) || 0}`;
  const routerCount = $('#nav-router-count');
  if (routerCount) routerCount.textContent = routerText;
  const rx = $('#nav-rx');
  if (rx) rx.textContent = fmtBits(summary.rxBps);
  const tx = $('#nav-tx');
  if (tx) tx.textContent = fmtBits(summary.txBps);
  const badge = $('#nav-count-routers');
  if (badge) badge.textContent = routerText;
}

function updateToggle(button, expanded, label, enabled) {
  if (!button) return;
  button.disabled = !enabled;
  button.dataset.hasMore = String(enabled);
  button.setAttribute('aria-expanded', String(expanded));
  const text = button.querySelector('span');
  if (text) text.textContent = expanded ? 'Sembunyikan' : label;
}

function topCard(row, index) {
  return `<article class="top-card top-clickable" data-top-customer="${Number(row.id) || 0}" role="button" tabindex="0" aria-label="Lihat traffic ${escapeHtml(row.name)}">
    <div class="top-card-head">
      ${rankBadge(index)}
      <div class="top-identity">
        <h4>${escapeHtml(row.name)}</h4>
        <div class="top-meta">${metaChips(row)}</div>
      </div>
      ${statusBadge(row.status)}
    </div>
    ${rateCells(row)}
  </article>`;
}

function topRow(row, index) {
  return `<article class="top-row top-clickable" data-top-customer="${Number(row.id) || 0}" role="button" tabindex="0" aria-label="Lihat traffic ${escapeHtml(row.name)}">
    ${rankBadge(index)}
    <div class="top-row-main">
      <div class="top-row-head">
        <strong>${escapeHtml(row.name)}</strong>
        ${statusBadge(row.status)}
      </div>
      <div class="top-meta">${metaChips(row)}</div>
    </div>
    ${rateCells(row)}
  </article>`;
}

function topDetailMarkup(row) {
  const totalBps = (Number(row.downloadBps) || 0) + (Number(row.uploadBps) || 0);
  const detail = (label, value, tone = '') => `
    <div class="top-detail-item ${tone}">
      <span>${label}</span>
      <strong>${escapeHtml(value)}</strong>
    </div>`;

  return `
    <div class="top-detail-head">
      <div class="top-identity">
        <h3>${escapeHtml(row.name)}</h3>
        <div class="top-meta">${metaChips(row)}</div>
      </div>
      ${statusBadge(row.status)}
    </div>
    <div class="top-detail-stats">
      <div class="chart-stat down"><span>Download</span><strong>${escapeHtml(fmtBits(row.downloadBps))}</strong></div>
      <div class="chart-stat up"><span>Upload</span><strong>${escapeHtml(fmtBits(row.uploadBps))}</strong></div>
      <div class="chart-stat time"><span>Total traffic</span><strong>${escapeHtml(fmtBits(totalBps))}</strong></div>
    </div>
    <div class="top-detail-rates">
      ${rateLine('↓ Download', row.downloadBps, row.maxDownloadBps, 'down')}
      ${rateLine('↑ Upload', row.uploadBps, row.maxUploadBps, 'up')}
    </div>
    <div class="top-detail-grid">
      ${detail('Total transfer', fmtBytes((Number(row.downloadBytes) || 0) + (Number(row.uploadBytes) || 0)))}
      ${detail('Transfer download', fmtBytes(row.downloadBytes), 'down')}
      ${detail('Transfer upload', fmtBytes(row.uploadBytes), 'up')}
      ${detail('Batas paket', `${fmtBits(row.maxDownloadBps)} ↓ / ${fmtBits(row.maxUploadBps)} ↑`)}
      ${detail('IP address', row.ipAddress || '-')}
      ${detail('Router', row.routerName || '-')}
      ${detail('Paket', row.planName || '-')}
      ${detail('Kode pelanggan', row.code || '-')}
    </div>
    <p class="muted top-detail-note">Angka diambil dari queue RouterOS dan diperbarui otomatis tiap 5 detik selama popup ini dibuka.</p>`;
}

function refreshTopDetail() {
  if (selectedTopId === null) return;
  const modal = $('#modal');
  if (!modal || modal.classList.contains('hidden')) {
    selectedTopId = null;
    return;
  }
  const row = latestTopCustomers.find((item) => item.id === selectedTopId);
  const form = $('#modal-form');
  if (row && form) form.innerHTML = topDetailMarkup(row);
}

function openTopCustomerDetail(id) {
  const row = latestTopCustomers.find((item) => item.id === id);
  if (!row) return;
  selectedTopId = id;
  openContentModal('Traffic pelanggan', topDetailMarkup(row), '560px');
}

function renderTopCustomers(rows) {
  const target = $('#traffic-top');
  latestTopCustomers = rows;
  const hasMore = rows.length > 3;
  updateToggle($('#top-more-toggle'), showAllTop, 'Lihat semua', hasMore);
  if (!rows.length) {
    target.innerHTML = '<p class="muted top-empty">Belum ada pelanggan bertraffic 5 menit terakhir.</p>';
    return;
  }
  const featured = rows.slice(0, 3).map(topCard).join('');
  const rest = rows.slice(3).map((row, index) => topRow(row, index + 3)).join('');
  const restClass = showAllTop ? 'top-rest' : 'top-rest hidden';
  target.innerHTML = `<div class="top-podium">${featured}</div>${rest ? `<div class="${restClass}">${rest}</div>` : ''}`;
}

function isUplink(router, item) {
  const uplink = String(router.uplink || '').trim().toLowerCase();
  return !!uplink && String(item.name || '').trim().toLowerCase() === uplink;
}

function interfaceRate(item) {
  return (Number(item.rxBps) || 0) + (Number(item.txBps) || 0);
}

function sortedInterfaces(router) {
  return [...(router.interfaces || [])].sort((a, b) => {
    const uplinkDiff = Number(isUplink(router, b)) - Number(isUplink(router, a));
    if (uplinkDiff) return uplinkDiff;
    if (a.running !== b.running) return a.running ? -1 : 1;
    return interfaceRate(b) - interfaceRate(a) || String(a.name).localeCompare(String(b.name));
  });
}

function interfaceRow(item, router, maxRate) {
  const running = Boolean(item.running);
  const role = isUplink(router, item) ? '<span class="iface-role">UPLINK</span>' : '';
  const comment = item.comment ? `<span class="iface-comment">${escapeHtml(item.comment)}</span>` : '';
  const note = running ? '' : '<span class="iface-note">Tidak ada traffic</span>';
  return `<article class="iface-row${running ? '' : ' down'}">
    <div class="iface-main">
      <span class="iface-dot ${running ? 'up' : 'down'}" role="img" aria-label="${running ? 'UP' : 'DOWN'}"></span>
      <div class="iface-identity">
        <div class="iface-name">${escapeHtml(item.name)}${role}</div>
        <div class="iface-sub">${comment}${note}${!comment && !note ? '<span class="iface-comment">Interface lokal</span>' : ''}</div>
      </div>
    </div>
    <div class="iface-rates">
      ${rateLine('↓ RX', item.rxBps, maxRate, 'down')}
      ${rateLine('↑ TX', item.txBps, maxRate, 'up')}
    </div>
    <div class="iface-total">Total: ${fmtBytes(item.rxBytes)} ↓ · ${fmtBytes(item.txBytes)} ↑</div>
  </article>`;
}

function compactInterfaceRow(item, router, maxRate) {
  const running = Boolean(item.running);
  const role = isUplink(router, item) ? '<span class="iface-role">UPLINK</span>' : '';
  const { percent } = rateInfo(item.rxBps, maxRate);
  return `<article class="iface-compact-row${running ? '' : ' down'}">
    <span class="iface-dot ${running ? 'up' : 'down'}" role="img" aria-label="${running ? 'UP' : 'DOWN'}"></span>
    <div class="iface-compact-main">
      <div class="iface-compact-name">${escapeHtml(item.name)}${role}</div>
      <div class="iface-compact-meter"><i style="width:${percent ?? 0}%"></i></div>
    </div>
    <div class="iface-compact-rates"><span>↓ ${fmtBits(item.rxBps)}</span><span>↑ ${fmtBits(item.txBps)}</span></div>
  </article>`;
}

function routerGroup(router, limit = Infinity) {
  const all = sortedInterfaces(router);
  const interfaces = all.slice(0, limit);
  const maxRate = Math.max(
    1,
    ...all.flatMap((item) => [Number(item.rxBps) || 0, Number(item.txBps) || 0]),
  );
  const up = all.filter((item) => item.running).length;
  const down = all.length - up;
  const uplink = router.uplink
    ? `<span class="iface-summary-chip">Uplink: <strong>${escapeHtml(router.uplink)}</strong></span>`
    : '';
  const body = !router.online
    ? `<p class="muted iface-offline">Router offline — data interface tidak tersedia${router.error ? `: ${escapeHtml(router.error)}` : ''}.</p>`
    : !interfaces.length
      ? '<p class="muted iface-offline">Tidak ada interface terdeteksi.</p>'
      : interfaces.map((item) => (limit === Infinity
        ? interfaceRow(item, router, maxRate)
        : compactInterfaceRow(item, router, maxRate))).join('');

  return `<section class="iface-group">
    <div class="iface-group-head row-between">
      <div class="iface-group-title">
        <svg class="icon"><use href="#i-router"/></svg>
        <h4>${escapeHtml(router.name)}</h4>
        <span class="badge ${router.online ? 'ONLINE' : 'OFFLINE'}">${router.online ? 'ONLINE' : 'OFFLINE'}</span>
      </div>
      <div class="iface-group-meta">
        <span>${interfaces.length} interface · ${up} UP · ${down} DOWN</span>
        ${uplink}
      </div>
    </div>
    <div class="iface-rows">${body}</div>
  </section>`;
}

function renderRouterSummary(routers) {
  $('#router-summary').innerHTML = routers.length
    ? routers.map((router) => `<span class="router-chip ${router.online ? 'online' : 'offline'}" title="${router.online ? 'ONLINE' : 'OFFLINE'}"><i></i>${escapeHtml(router.name)}</span>`).join('')
    : '<span class="muted">Belum ada router terdaftar.</span>';
}

function renderInterfaces(routers) {
  const target = $('#interface-table');
  const totalInterfaces = routers.reduce((sum, router) => sum + (router.interfaces || []).length, 0);
  const hasMore = routers.length > 1 || totalInterfaces > 3;
  updateToggle($('#iface-more-toggle'), showAllInterfaces, 'Lihat interface', hasMore);

  if (!routers.length) {
    target.innerHTML = '<p class="muted top-empty">Belum ada router terdaftar.</p>';
    return;
  }

  const source = showAllInterfaces
    ? routers
    : [routers.find((router) => router.online) || routers[0]];
  const limit = showAllInterfaces ? Infinity : 3;
  target.innerHTML = source.map((router) => routerGroup(router, limit)).join('');
}

export async function loadTraffic(silent = false) {
  try {
    const data = await api('/traffic');
    const summary = data.summary;
    const offline = data.routers.filter((router) => !router.online);

    renderTrafficHeadline(summary);
    renderIdleCustomers(data);
    renderNavStatus(summary, offline.length);

    const topCustomers = data.routers
      .flatMap((router) => (router.topCustomers || []).map((row) => ({ ...row, routerName: router.name })))
      .sort((a, b) => (Number(b.downloadBps) + Number(b.uploadBps)) - (Number(a.downloadBps) + Number(a.uploadBps)))
      .slice(0, 8);

    renderTopCustomers(topCustomers);
    refreshTopDetail();

    latestRouters = data.routers;
    renderRouterSummary(latestRouters);
    renderInterfaces(latestRouters);

    $('#traffic-live').classList.toggle('offline', offline.length > 0);
    $('#traffic-live-text').textContent = offline.length ? 'Router offline' : 'Live';
    $('#traffic-time').textContent = `${new Date(data.generatedAt).toLocaleTimeString('id-ID')} · ${data.summary.onlineRouters}/${data.summary.totalRouters} router`;
    $('#traffic-error').textContent = offline
      .map((router) => `${router.name}: ${router.error}`)
      .join(' • ');
  } catch (error) {
    $('#traffic-live').classList.add('offline');
    $('#traffic-live-text').textContent = 'Offline';
    $('#traffic-error').textContent = error.message;
    if (!silent) showToast(error.message, true);
  }
}

function renderSparkline(samples) {
  const target = $('#traffic-history');
  if (!samples || !samples.length) {
    target.innerHTML = '<p class="muted">Belum ada sampel traffic 60 menit terakhir.</p>';
    return;
  }

  const width = 600;
  const height = 120;
  const padding = 8;
  const maxRate = Math.max(
    1,
    ...samples.flatMap((sample) => [Number(sample.rxBps) || 0, Number(sample.txBps) || 0]),
  );
  const points = (key) => samples.map((sample, index) => {
    const x = padding + (index / (samples.length - 1 || 1)) * (width - 2 * padding);
    const y = height - padding - (Number(sample[key] || 0) / maxRate) * (height - 2 * padding);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  const latest = samples[samples.length - 1];
  const first = samples[0];
  const startTime = first.at ? new Date(first.at).toLocaleTimeString('id-ID') : '-';
  const endTime = latest.at ? new Date(latest.at).toLocaleTimeString('id-ID') : '-';

  target.innerHTML = `
    <div class="sparkline-head row-between">
      <div class="sparkline-legend">
        <span><i class="legend-rx"></i> Download ${fmtBits(latest.rxBps)}</span>
        <span><i class="legend-tx"></i> Upload ${fmtBits(latest.txBps)}</span>
        <span class="muted">${samples.length} sampel · ${escapeHtml(fmtDate(latest.at))}</span>
      </div>
      <span class="muted">${escapeHtml(startTime)} – ${escapeHtml(endTime)}</span>
    </div>
    <svg class="sparkline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Grafik traffic 60 menit terakhir">
      <line x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" class="sparkline-axis" />
      <polyline points="${points('rxBps')}" class="sparkline-rx" />
      <polyline points="${points('txBps')}" class="sparkline-tx" />
    </svg>
  `;
}

function renderChartStats(samples) {
  const target = $('#traffic-chart-stats');
  if (!samples || !samples.length) {
    target.innerHTML = '';
    return;
  }
  const rx = samples.map((sample) => Number(sample.rxBps) || 0);
  const tx = samples.map((sample) => Number(sample.txBps) || 0);
  const peakRx = Math.max(...rx);
  const avgRx = rx.reduce((sum, value) => sum + value, 0) / rx.length;
  const peakAt = samples[rx.indexOf(peakRx)]?.at
    ? new Date(samples[rx.indexOf(peakRx)].at).toLocaleTimeString('id-ID')
    : '-';
  const stat = (label, value, tone) => `<div class="chart-stat ${tone}"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`;
  target.innerHTML = [
    stat('Puncak download', fmtBits(peakRx), 'down'),
    stat('Rata-rata download', fmtBits(avgRx), 'down'),
    stat('Puncak upload', fmtBits(Math.max(...tx)), 'up'),
    stat('Waktu puncak', peakAt, 'time'),
  ].join('');
}

export async function loadTrafficHistory(silent = false) {
  try {
    const data = await api('/traffic/history?minutes=60');
    const samples = Array.isArray(data) ? data : (data?.samples || []);
    renderSparkline(samples);
    renderChartStats(samples);
  } catch (error) {
    $('#traffic-history').innerHTML = '<p class="muted">Riwayat traffic belum tersedia.</p>';
    $('#traffic-chart-stats').innerHTML = '';
    if (!silent) showToast(error.message, true);
  }
}

function setIdleHidden(hidden) {
  idleInfoHidden = hidden;
  writeIdleHidden(hidden);
  applyIdleVisibility();
}

function setupTrafficToggles() {
  const topTarget = $('#traffic-top');
  if (topTarget) {
    const openFrom = (element) => openTopCustomerDetail(Number(element.dataset.topCustomer));
    topTarget.addEventListener('click', (event) => {
      const card = event.target.closest('[data-top-customer]');
      if (card) openFrom(card);
    });
    topTarget.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const card = event.target.closest('[data-top-customer]');
      if (card) {
        event.preventDefault();
        openFrom(card);
      }
    });
  }

  const idlePanel = $('#traffic-idle');
  if (idlePanel) {
    idlePanel.addEventListener('click', (event) => {
      if (event.target.closest('[data-idle-hide]')) setIdleHidden(true);
    });
  }

  const idleToggle = $('#traffic-idle-toggle');
  if (idleToggle) {
    idleToggle.addEventListener('click', () => setIdleHidden(!idleInfoHidden));
  }

  const topButton = $('#top-more-toggle');
  if (topButton) {
    topButton.addEventListener('click', () => {
      showAllTop = !showAllTop;
      const rest = $('#traffic-top .top-rest');
      if (rest) rest.classList.toggle('hidden', !showAllTop);
      updateToggle(topButton, showAllTop, 'Lihat semua', topButton.dataset.hasMore === 'true');
    });
  }

  const interfaceButton = $('#iface-more-toggle');
  if (interfaceButton) {
    interfaceButton.addEventListener('click', () => {
      showAllInterfaces = !showAllInterfaces;
      const target = $('#interface-table');
      target.classList.toggle('iface-compact', !showAllInterfaces);
      target.classList.toggle('iface-expanded', showAllInterfaces);
      renderInterfaces(latestRouters);
    });
  }
}
setupTrafficToggles();

export function startTrafficPolling() {
  stopTrafficPolling();
  loadTraffic(true);
  loadTrafficHistory(true);
  const trafficVisible = () => ['section-dashboard', 'section-traffic']
    .some((id) => {
      const section = document.getElementById(id);
      return section && !section.classList.contains('hidden');
    });

  trafficTimer = setInterval(() => {
    if (trafficVisible()) loadTraffic(true);
  }, 5000);
  historyTimer = setInterval(() => {
    if (trafficVisible()) loadTrafficHistory(true);
  }, 60000);
}

export function stopTrafficPolling() {
  if (trafficTimer) clearInterval(trafficTimer);
  if (historyTimer) clearInterval(historyTimer);
  trafficTimer = null;
  historyTimer = null;
}

window.addEventListener('billing:logout', () => {
  stopTrafficPolling();
  selectedTopId = null;
});
