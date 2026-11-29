import { $, api, fmtDate, renderTable, showToast } from './core.js?v=20261129p';

let filterTimer = null;

export async function loadLogs() {
  const params = new URLSearchParams();
  const limit = Number($('#audit-limit').value) || 100;
  const actor = $('#audit-actor').value.trim();
  const action = $('#audit-action').value.trim();
  const from = $('#audit-from').value;
  const to = $('#audit-to').value;

  params.set('limit', String(limit));
  if (actor) params.set('actor', actor);
  if (action) params.set('action', action);
  if (from) params.set('from', from);
  if (to) params.set('to', to);

  const data = await api(`/audit-logs?${params.toString()}`);
  renderTable('#logs-table', [
    { key: 'createdAt', label: 'Waktu', render: (row) => fmtDate(row.createdAt) },
    { key: 'action', label: 'Aksi' },
    { key: 'actor', label: 'Aktor' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'detail', label: 'Detail' },
  ], data);
}

export function initAudit() {
  $('#audit-reload').addEventListener('click', () => {
    loadLogs().catch((error) => showToast(error.message, true));
  });
  $('#audit-actor').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      clearTimeout(filterTimer);
      loadLogs().catch((error) => showToast(error.message, true));
    }
  });
  $('#audit-action').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      clearTimeout(filterTimer);
      loadLogs().catch((error) => showToast(error.message, true));
    }
  });
  $('#audit-actor').addEventListener('input', scheduleReload);
  ['#audit-action', '#audit-from', '#audit-to', '#audit-limit'].forEach((selector) => {
    $(selector).addEventListener('change', scheduleReload);
  });
}

function scheduleReload() {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    loadLogs().catch((error) => showToast(error.message, true));
  }, 250);
}
