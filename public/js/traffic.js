import {
  $, api, escapeHtml, fmtBits, fmtBytes, fmtDate, renderStats, renderTable, showToast,
} from './core.js';

let trafficTimer = null;
let historyTimer = null;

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

function topCard(row, index) {
  return `<article class="top-card">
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
  return `<article class="top-row">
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

function renderTopCustomers(rows) {
  const target = $('#traffic-top');
  if (!rows.length) {
    target.innerHTML = '<p class="muted top-empty">Belum ada pelanggan bertraffic 5 menit terakhir.</p>';
    return;
  }
  const featured = rows.slice(0, 3).map(topCard).join('');
  const rest = rows.slice(3).map((row, index) => topRow(row, index + 3)).join('');
  target.innerHTML = `<div class="top-podium">${featured}</div>${rest ? `<div class="top-rest">${rest}</div>` : ''}`;
}

export async function loadTraffic(silent = false) {
  try {
    const data = await api('/traffic');
    const summary = data.summary;
    const offline = data.routers.filter((router) => !router.online);

    renderStats('#traffic-summary', [
      { label: 'Download uplink', value: fmtBits(summary.rxBps), icon: 'download', tone: 'cyan' },
      { label: 'Upload uplink', value: fmtBits(summary.txBps), icon: 'upload', tone: 'green' },
      { label: 'Pelanggan bertraffic', value: summary.activeCustomers, icon: 'users', tone: '' },
      { label: 'Total transfer uplink', value: fmtBytes(summary.rxBytes + summary.txBytes), icon: 'activity', tone: 'amber' },
    ]);

    const topCustomers = data.routers
      .flatMap((router) => (router.topCustomers || []).map((row) => ({ ...row, routerName: router.name })))
      .sort((a, b) => (Number(b.downloadBps) + Number(b.uploadBps)) - (Number(a.downloadBps) + Number(a.uploadBps)))
      .slice(0, 8);

    renderTopCustomers(topCustomers);

    renderTable('#interface-table', [
      { key: 'routerName', label: 'Router' },
      { key: 'name', label: 'Interface', render: (row) => row.comment ? `${row.name} · ${row.comment}` : row.name },
      { key: 'running', label: 'Status', html: (row) => `<span class="badge ${row.running ? 'ONLINE' : 'OFFLINE'}">${row.running ? 'UP' : 'DOWN'}</span>` },
      { key: 'rxBps', label: 'RX', render: (row) => fmtBits(row.rxBps) },
      { key: 'txBps', label: 'TX', render: (row) => fmtBits(row.txBps) },
      { key: 'rxBytes', label: 'Total RX', render: (row) => fmtBytes(row.rxBytes) },
      { key: 'txBytes', label: 'Total TX', render: (row) => fmtBytes(row.txBytes) },
    ], data.routers.flatMap((router) =>
      router.interfaces.map((item) => ({ ...item, routerName: router.name })),
    ));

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

export async function loadTrafficHistory(silent = false) {
  try {
    const data = await api('/traffic/history?minutes=60');
    const samples = Array.isArray(data) ? data : (data?.samples || []);
    renderSparkline(samples);
  } catch (error) {
    $('#traffic-history').innerHTML = '<p class="muted">Riwayat traffic belum tersedia.</p>';
    if (!silent) showToast(error.message, true);
  }
}

export function startTrafficPolling() {
  stopTrafficPolling();
  loadTraffic(true);
  loadTrafficHistory(true);
  trafficTimer = setInterval(() => {
    const section = document.getElementById('section-dashboard');
    if (section && !section.classList.contains('hidden')) loadTraffic(true);
  }, 5000);
  historyTimer = setInterval(() => {
    const section = document.getElementById('section-dashboard');
    if (section && !section.classList.contains('hidden')) loadTrafficHistory(true);
  }, 60000);
}

export function stopTrafficPolling() {
  if (trafficTimer) clearInterval(trafficTimer);
  if (historyTimer) clearInterval(historyTimer);
  trafficTimer = null;
  historyTimer = null;
}

window.addEventListener('billing:logout', stopTrafficPolling);
