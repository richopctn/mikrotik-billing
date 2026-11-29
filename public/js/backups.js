import {
  $, api, confirmDialog, escapeHtml, fmtBytes, fmtDate, renderTable, showToast, state,
} from './core.js?v=20261129h';

async function downloadBackup(name) {
  try {
    const response = await fetch(`/api/backup/${encodeURIComponent(name)}/download`, {
      headers: state.token ? { Authorization: `Bearer ${state.token}` } : {},
    });
    if (!response.ok) {
      const json = await response.json().catch(() => ({}));
      throw new Error(json.message || 'Gagal mengunduh backup');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    showToast(error.message, true);
  }
}

export async function loadBackups() {
  const rows = await api('/backup');
  renderTable('#backups-table', [
    {
      key: 'name',
      label: 'Nama file',
      html: (row) => `<span class="cell-main">${escapeHtml(row.name)}</span>`,
    },
    { key: 'bytes', label: 'Ukuran', render: (row) => fmtBytes(row.bytes) },
    { key: 'createdAt', label: 'Dibuat', render: (row) => fmtDate(row.createdAt) },
    {
      key: 'kind',
      label: 'Jenis',
      render: (row) => (/-database\./.test(row.name) ? 'Database' : /-router-/.test(row.name) ? 'Router' : 'Lainnya'),
    },
  ], rows, [
    { label: 'Unduh', icon: 'download', run: (row) => downloadBackup(row.name) },
    {
      label: 'Hapus',
      icon: 'trash',
      className: 'danger',
      run: async (row) => {
        const ok = await confirmDialog({
          title: 'Hapus backup',
          message: `Hapus file ${row.name}? Tindakan ini tidak bisa dibatalkan.`,
          confirmLabel: 'Hapus',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/backup/${encodeURIComponent(row.name)}`, { method: 'DELETE' });
          showToast('Backup dihapus');
          await loadBackups();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ]);
}

async function createBackup(kind) {
  try {
    const result = kind === 'database'
      ? await api('/backup/database', { method: 'POST' })
      : await api('/backup', { method: 'POST' });
    const routerCount = result.routers?.length ?? 0;
    showToast(
      kind === 'database'
        ? `Backup database dibuat: ${result.file}`
        : `Backup selesai: database + ${routerCount} router`,
    );
    await loadBackups();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function restoreBackup() {
  const input = $('#restore-file');
  const file = input.files?.[0];
  if (!file) {
    showToast('Pilih file backup database terlebih dahulu', true);
    return;
  }

  const includeAdmins = $('#restore-admins').checked;
  const ok = await confirmDialog({
    title: 'Pulihkan database',
    message: includeAdmins
      ? 'Data saat ini akan DITIMPA, termasuk akun admin. Anda mungkin perlu login ulang dengan akun dari backup.'
      : 'Data pelanggan, paket, pembayaran, dan log akan DITIMPA dari file backup. Akun admin tetap dipertahankan.',
    confirmLabel: 'Pulihkan',
    danger: true,
  });
  if (!ok) return;

  const form = new FormData();
  form.append('file', file);
  form.append('includeAdmins', includeAdmins ? 'true' : 'false');

  try {
    const result = await api('/backup/restore', { method: 'POST', body: form });
    showToast(result.note || 'Database berhasil dipulihkan');
    input.value = '';
    await loadBackups();
  } catch (error) {
    showToast(error.message, true);
  }
}

export function initBackups() {
  $('#backup-all').addEventListener('click', () => createBackup('all'));
  $('#backup-database').addEventListener('click', () => createBackup('database'));
  $('#backup-reload').addEventListener('click', () => {
    loadBackups().catch((error) => showToast(error.message, true));
  });
  $('#restore-button').addEventListener('click', restoreBackup);
}
