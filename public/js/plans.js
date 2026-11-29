import {
  api, confirmDialog, escapeHtml, fmtMoney, icon, loadMeta, openForm, renderTable, showToast, state,
} from './core.js?v=20261129r';

export function planForm(row) {
  const fields = [
    { name: 'name', label: 'Nama paket', required: true },
    { name: 'price', label: 'Harga (Rp)', type: 'number', step: '1000', required: true },
    { name: 'durationDays', label: 'Masa aktif (hari)', type: 'number', required: true },
    { name: 'maxLimit', label: 'Batas kecepatan (mis. 10M/20M)', required: true },
    { name: 'burstLimit', label: 'Batas burst' },
    { name: 'burstThreshold', label: 'Ambang burst' },
    { name: 'burstTime', label: 'Waktu burst' },
    {
      name: 'routerId',
      label: 'Router (opsional)',
      type: 'select',
      nullable: true,
      options: [
        { value: '', label: '(semua router)' },
        ...state.routers.map((router) => ({ value: router.id, label: router.name })),
      ],
    },
    { name: 'isActive', label: 'Aktif dipakai', type: 'checkbox' },
    { name: 'description', label: 'Keterangan', type: 'textarea' },
  ];

  const values = {
    ...(row || {}),
    routerId: row?.routerId ?? '',
    isActive: row ? row.isActive : true,
  };

  openForm(row ? `Edit paket ${escapeHtml(row.name)}` : 'Tambah paket', fields, values, async (data) => {
    const payload = {
      ...data,
      routerId: data.routerId === null || data.routerId === '' ? null : Number(data.routerId),
    };
    if (row) await api(`/plans/${row.id}`, { method: 'PUT', body: payload });
    else await api('/plans', { method: 'POST', body: payload });
    await loadMeta();
    await loadPlans();
  });
}

export async function loadPlans() {
  const data = await api('/plans');
  renderTable('#plans-table', [
    { key: 'name', label: 'Nama' },
    { key: 'price', label: 'Harga', render: (row) => `Rp ${fmtMoney(row.price)}` },
    { key: 'durationDays', label: 'Masa aktif', render: (row) => `${row.durationDays} hari` },
    { key: 'maxLimit', label: 'Batas kecepatan' },
    { key: 'router', label: 'Router', render: (row) => row.router?.name || 'Semua' },
  ], data, [
    { label: 'Edit', icon: 'edit', run: (row) => planForm(row) },
    {
      label: 'Hapus',
      icon: 'trash',
      className: 'danger',
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Hapus paket',
          message: `Hapus paket ${escapeHtml(row.name)}?`,
          confirmLabel: 'Hapus',
          danger: true,
        });
        if (!confirmed) return;
        try {
          await api(`/plans/${row.id}`, { method: 'DELETE' });
          await loadPlans();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ]);
}
