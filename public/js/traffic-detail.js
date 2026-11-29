import {
  $, escapeHtml, fmtBits, fmtBytes, openContentModal,
} from './core.js?v=20261129m';

export function rateInfo(bps, maxBps) {
  const value = Math.max(0, Number(bps) || 0);
  const limit = Math.max(0, Number(maxBps) || 0);
  return {
    value,
    percent: limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : null,
  };
}

export function rateLine(label, bps, maxBps, direction) {
  const { value, percent } = rateInfo(bps, maxBps);
  const hot = percent !== null && percent >= 80 ? ' hot' : '';
  const detail = percent === null ? fmtBits(value) : `${fmtBits(value)} · ${percent}%`;
  return `<div class="top-rate">
    <div class="top-rate-head"><span>${label}</span><strong>${escapeHtml(detail)}</strong></div>
    <div class="top-meter ${direction}${hot}"><i style="width:${percent ?? 0}%"></i></div>
  </div>`;
}

export function statusBadge(status) {
  const value = String(status || '-').toUpperCase();
  const className = value.replace(/[^A-Z]/g, '').slice(0, 20) || 'OFFLINE';
  return `<span class="badge ${escapeHtml(className)}">${escapeHtml(value)}</span>`;
}

export function metaChips(row) {
  return [
    row.code ? `<span class="top-chip">${escapeHtml(row.code)}</span>` : '',
    row.planName ? `<span class="top-chip">${escapeHtml(row.planName)}</span>` : '',
    row.ipAddress ? `<span class="top-chip mono">${escapeHtml(row.ipAddress)}</span>` : '',
    row.routerName ? `<span class="top-chip">${escapeHtml(row.routerName)}</span>` : '',
  ].filter(Boolean).join('');
}

export function customerTrafficMarkup(row) {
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
    <p class="muted top-detail-note">${row.trafficPending
      ? 'Mengambil data traffic dari router…'
      : row.trafficMissing
        ? 'Pelanggan ini belum punya queue aktif di RouterOS, jadi belum ada traffic yang tercatat.'
        : 'Angka diambil dari queue RouterOS dan diperbarui otomatis tiap 5 detik selama popup ini dibuka.'}</p>`;
}

export function customerTrafficSection(row) {
  return `<div id="customer-traffic-section">${customerTrafficMarkup(row)}</div>`;
}

export function openCustomerTraffic(row) {
  openContentModal('Traffic pelanggan', customerTrafficMarkup(row), '560px');
}

export function renderCustomerTrafficIntoForm(row) {
  const target = $('#customer-traffic-section') || $('#modal-form');
  if (target) target.innerHTML = customerTrafficMarkup(row);
}
