import {
  $, api, closeModal, confirmDialog, escapeHtml, fmtDate, icon, loadMeta,
  openContentModal, openForm, renderTable, showToast,
} from './core.js?v=20261129r';
import { loadCustomers } from './customers.js?v=20261129r';

function diagnoseItem(ok, label, detail = '') {
  return `<li class="diagnose-item ${ok ? 'ok' : 'bad'}">
    ${icon(ok ? 'check' : 'x')}
    <span>${escapeHtml(label)}${detail ? `<small>${escapeHtml(detail)}</small>` : ''}</span>
  </li>`;
}

function diagnoseList(values) {
  const items = Array.isArray(values) ? values : [];
  if (!items.length) return '<span class="muted">Tidak ada</span>';
  return items.map((item) => `<code>${escapeHtml(item)}</code>`).join(' ');
}

export async function openDiagnose(router) {
  try {
    const data = await api(`/routers/${router.id}/diagnose`);
    const lists = data.lists || {};
    const queues = data.queues || {};
    const isolation = data.isolation || {};
    const missing = Array.isArray(isolation.missing) ? isolation.missing : [];

    const html = `
      <div class="diagnose-result">
        <p class="muted">Diperiksa ${escapeHtml(fmtDate(data.checkedAt))}</p>
        <ul class="diagnose-list">
          ${diagnoseItem(!!data.online, 'Koneksi router', data.online ? 'Tersambung' : (data.error || 'Tidak tersambung'))}
          ${diagnoseItem(!!data.identity, 'Identitas RouterOS', data.identity || '-')}
          ${diagnoseItem(!!data.version, 'Versi RouterOS', data.version || '-')}
          ${diagnoseItem(Number(lists.active) > 0, 'Address-list aktif', `${Number(lists.active || 0)} entry`)}
          ${diagnoseItem(lists.expired !== undefined, 'Address-list expired', `${Number(lists.expired || 0)} entry`)}
          ${diagnoseItem(lists.allowed !== undefined && lists.allowed !== null, 'Address-list allowed', lists.allowed === undefined || lists.allowed === null ? 'Tidak tersedia' : `${Number(lists.allowed)} entry`)}
          ${diagnoseItem(Number(queues.total) > 0, 'Queue billing', `${Number(queues.total || 0)} queue · ${Number(queues.disabled || 0)} nonaktif`)}
          ${diagnoseItem(!!isolation.complete, 'Aturan isolasi', isolation.complete ? 'Lengkap' : `Kurang: ${missing.join(', ') || 'tidak diketahui'}`)}
        </ul>
        <div class="diagnose-rules">
          <div><span>Filter</span><div>${diagnoseList(isolation.filter)}</div></div>
          <div><span>NAT</span><div>${diagnoseList(isolation.nat)}</div></div>
          <div><span>DNS</span><div>${diagnoseList(isolation.dns)}</div></div>
        </div>
        <h4>Item yang kurang</h4>
        <div class="diagnose-missing">${missing.length ? diagnoseList(missing) : '<span class="badge ONLINE">Lengkap</span>'}</div>
      </div>
    `;
    openContentModal(`Cek isolir · ${escapeHtml(data.name || router.name)}`, html, '720px');
  } catch (error) {
    showToast(error.message, true);
  }
}

export async function backupRouter(router) {
  try {
    const result = await api(`/backup/router/${router.id}`, { method: 'POST' });
    showToast(result?.file ? `Backup tersimpan: ${result.file}` : 'Backup router berhasil');
  } catch (error) {
    if (/404|not found|tidak ditemukan/i.test(error.message)) {
      showToast('Fitur backup router belum tersedia di server', true);
      return;
    }
    showToast(error.message, true);
  }
}

export function routerForm(row) {
  const fields = [
    { name: 'name', label: 'Nama router', required: true },
    { name: 'host', label: 'Host / IP', required: true },
    { name: 'port', label: 'Port API (8728 · TLS 8729)', type: 'number', required: true },
    { name: 'user', label: 'User API', required: true },
    {
      name: 'password',
      label: row ? 'Kata sandi API (kosongkan jika tidak diubah)' : 'Kata sandi API',
      type: 'password',
      required: !row,
    },
    { name: 'useTls', label: 'Gunakan API-SSL (TLS)', type: 'checkbox' },
    { name: 'rejectUnauthorized', label: 'Validasi sertifikat TLS', type: 'checkbox' },
    { name: 'activeList', label: 'Address-list aktif' },
    { name: 'expiredList', label: 'Address-list expired' },
    { name: 'queuePrefix', label: 'Prefix nama queue' },
  ];

  const values = {
    ...(row || {}),
    port: row?.port ?? (row?.useTls ? 8729 : 8728),
    password: '',
    activeList: row?.activeList ?? 'billing-active',
    expiredList: row?.expiredList ?? 'billing-expired',
    queuePrefix: row?.queuePrefix ?? 'bill-',
    rejectUnauthorized: row ? row.rejectUnauthorized : false,
  };

  openForm(row ? `Edit router ${escapeHtml(row.name)}` : 'Tambah router', fields, values, async (data) => {
    const payload = { ...data, port: Number(data.port) };
    if (row && !payload.password) delete payload.password;
    if (row) await api(`/routers/${row.id}`, { method: 'PUT', body: payload });
    else await api('/routers', { method: 'POST', body: payload });
    await loadMeta();
    await loadRouters();
  });
}

export async function openImport(router) {
  showToast('Membaca queue dari router...');
  let preview;
  try {
    preview = await api(`/routers/${router.id}/import/preview`);
  } catch (error) {
    showToast(error.message, true);
    return;
  }

  closeModal();
  $('#modal-title').textContent = `Import pelanggan dari ${router.name}`;
  $('.modal-card').style.maxWidth = '920px';
  const form = $('#modal-form');
  form.innerHTML = '';

  const note = document.createElement('p');
  note.className = 'muted import-note';
  note.textContent =
    `${preview.summary.totalQueues} queue ditemukan · ${preview.summary.importable} bisa diimpor · ` +
    `${preview.summary.disabled} nonaktif · ${preview.summary.duplicate} sudah ada · ` +
    `${preview.skipped.length} dilewati. Paket otomatis memakai harga Rp0 dan masa aktif 30 hari (bisa diedit).`;
  form.appendChild(note);

  const toolbar = document.createElement('div');
  toolbar.className = 'import-toolbar';
  toolbar.innerHTML = `
    <button type="button" data-import="all">${icon('check', 'Pilih semua aktif')}</button>
    <button type="button" data-import="none">${icon('x', 'Kosongkan pilihan')}</button>
  `;
  form.appendChild(toolbar);

  const wrap = document.createElement('div');
  wrap.className = 'table-wrap import-list';
  const rows = preview.candidates.length
    ? preview.candidates.map((item) => {
        const active = !item.disabled && item.maxLimit !== '0/0';
        const reason = item.reason
          ? `<span class="import-reason">${escapeHtml(item.reason)}</span>`
          : '';
        const iconName = item.status === 'ACTIVE' ? 'check' : 'lock';
        return `
          <tr>
            <td><input type="checkbox" name="queueIds" value="${escapeHtml(item.queueId)}"
              data-active="${active ? '1' : '0'}" ${item.selected ? 'checked' : ''}
              ${item.duplicate ? 'disabled' : ''} /></td>
            <td>${escapeHtml(item.queueName)}</td>
            <td>${escapeHtml(item.ipAddress)}</td>
            <td>${escapeHtml(item.planName)}</td>
            <td>${escapeHtml(item.suggestedCode)}</td>
            <td><span class="badge ${escapeHtml(item.status)}">${icon(iconName)}${escapeHtml(item.status)}</span>${reason}</td>
          </tr>
        `;
      }).join('')
    : '<tr><td colspan="6">Belum ada queue yang bisa diimpor</td></tr>';

  wrap.innerHTML = `
    <table>
      <thead><tr><th></th><th>Nama queue</th><th>IP</th><th>Paket</th><th>Kode</th><th>Status</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
  form.appendChild(wrap);

  toolbar.addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-import]')
      : null;
    if (!button) return;
    const selectAll = button.dataset.import === 'all';
    form.querySelectorAll('input[name="queueIds"]').forEach((input) => {
      if (input.disabled) return;
      input.checked = selectAll ? input.dataset.active === '1' : false;
    });
  });

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.innerHTML = icon('upload', 'Import terpilih');
  actions.appendChild(submit);
  form.appendChild(actions);

  $('#modal').classList.remove('hidden');

  form.onsubmit = async (event) => {
    event.preventDefault();
    const queueIds = Array.from(form.querySelectorAll('input[name="queueIds"]:checked'))
      .map((input) => input.value);
    if (!queueIds.length) {
      showToast('Pilih minimal satu pelanggan', true);
      return;
    }

    submit.disabled = true;
    try {
      const result = await api(`/routers/${router.id}/import`, {
        method: 'POST',
        body: { queueIds },
      });
      showToast(
        `${result.imported} pelanggan diimpor` +
        (result.plansCreated ? ` · ${result.plansCreated} paket dibuat` : ''),
      );
      $('#modal').classList.add('hidden');
      await loadMeta();
      await loadCustomers();
      await loadRouters();
    } catch (error) {
      showToast(error.message, true);
    } finally {
      submit.disabled = false;
    }
  };
}

export async function loadRouters() {
  const data = await api('/routers');
  renderTable('#routers-table', [
    { key: 'name', label: 'Nama' },
    { key: 'host', label: 'Host' },
    { key: 'port', label: 'Port' },
    { key: 'useTls', label: 'TLS', render: (row) => (row.useTls ? 'Ya' : 'Tidak') },
    { key: 'status', label: 'Status', badge: true },
  ], data, [
    {
      label: 'Uji koneksi',
      icon: 'zap',
      run: async (row) => {
        try {
          const result = await api(`/routers/${row.id}/test`, { method: 'POST' });
          showToast(`Terhubung · RouterOS ${result.version}`);
          await loadRouters();
        } catch (error) {
          showToast(error.message, true);
          await loadRouters();
        }
      },
    },
    {
      label: 'Cek isolir',
      icon: 'shield',
      run: (row) => openDiagnose(row),
    },
    {
      label: 'Backup',
      icon: 'download',
      run: (row) => backupRouter(row),
    },
    {
      label: 'Import',
      icon: 'upload',
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Import pelanggan',
          message: `Baca queue dari router ${row.name} untuk diimpor?`,
          confirmLabel: 'Lanjutkan',
        });
        if (confirmed) openImport(row);
      },
    },
    { label: 'Edit', icon: 'edit', run: (row) => routerForm(row) },
    {
      label: 'Hapus',
      icon: 'trash',
      className: 'danger',
      run: async (row) => {
        const confirmed = await confirmDialog({
          title: 'Hapus router',
          message: `Hapus router ${escapeHtml(row.name)}?`,
          confirmLabel: 'Hapus',
          danger: true,
        });
        if (!confirmed) return;
        try {
          await api(`/routers/${row.id}`, { method: 'DELETE' });
          await loadRouters();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ]);
}
