import {
  $, api, confirmDialog, escapeHtml, fmtDate, openForm, renderTable, showToast,
} from './core.js?v=20261129r';

function adminForm(row) {
  const fields = row
    ? [
        { name: 'name', label: 'Nama', required: true },
        { name: 'role', label: 'Peran', required: true },
        { name: 'password', label: 'Kata sandi baru / reset (kosongkan jika tidak diubah)', type: 'password' },
      ]
    : [
        { name: 'username', label: 'Username (huruf kecil)', required: true, placeholder: 'operator1' },
        { name: 'name', label: 'Nama', required: true },
        { name: 'password', label: 'Kata sandi (minimal 8 karakter)', type: 'password', required: true },
        { name: 'role', label: 'Peran', required: true },
      ];

  openForm(row ? `Edit admin ${row.username}` : 'Tambah admin', fields, row || { role: 'admin' }, async (data) => {
    await api(row ? `/admins/${row.id}` : '/admins', {
      method: row ? 'PUT' : 'POST',
      body: data,
    });
    showToast(row ? 'Admin diperbarui' : `Admin dibuat dengan username ${String(data.username).trim().toLowerCase()}`);
    await loadAdmins();
  });
}

export async function loadAdmins() {
  const rows = await api('/admins');
  renderTable('#admins-table', [
    { key: 'username', label: 'Username', html: (row) => `<span class="cell-main">${escapeHtml(row.username)}</span>` },
    { key: 'name', label: 'Nama' },
    { key: 'role', label: 'Peran', badge: true, render: (row) => String(row.role || '').toUpperCase() },
    { key: 'createdAt', label: 'Dibuat', render: (row) => fmtDate(row.createdAt) },
  ], rows, [
    { label: 'Edit', icon: 'edit', run: (row) => adminForm(row) },
    {
      label: 'Hapus',
      icon: 'trash',
      className: 'danger',
      visible: (row) => row.username !== 'kanaya',
      run: async (row) => {
        const ok = await confirmDialog({
          title: 'Hapus admin',
          message: `Hapus akun ${row.username}?`,
          confirmLabel: 'Hapus',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/admins/${row.id}`, { method: 'DELETE' });
          showToast('Admin dihapus');
          await loadAdmins();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ]);
}

export function initAdmins() {
  $('#admin-add').addEventListener('click', () => adminForm(null));
  $('#admin-reload').addEventListener('click', () => {
    loadAdmins().catch((error) => showToast(error.message, true));
  });
  $('#password-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form));
    try {
      await api('/auth/password', { method: 'POST', body: payload });
      form.reset();
      showToast('Kata sandi berhasil diubah');
    } catch (error) {
      showToast(error.message, true);
    }
  });
}
