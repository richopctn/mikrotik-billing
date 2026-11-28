const $ = (selector) => document.querySelector(selector);

const state = {
  token: localStorage.getItem('billing_token') || '',
  admin: null,
  routers: [],
  plans: [],
};

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));

const fmtMoney = (value) => new Intl.NumberFormat('id-ID').format(Number(value || 0));

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
};

const toLocalInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

function showToast(message, isError = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast show${isError ? ' error' : ''}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.className = 'toast';
  }, 3200);
}

async function api(path, options = {}) {
  const { method = 'GET', body } = options;
  const headers = {};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const response = await fetch(`/api${path}`, { method, headers, body: payload });
  let json = {};
  try {
    json = await response.json();
  } catch {
    json = {};
  }

  if (!response.ok) {
    if (response.status === 401 && state.token) logout();
    throw new Error(json.message || `Permintaan gagal (${response.status})`);
  }
  return json.data;
}

function renderTable(tableSelector, columns, rows, actions = []) {
  const tbody = $(tableSelector).querySelector('tbody');
  tbody.innerHTML = '';

  if (!rows || rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = columns.length + (actions.length ? 1 : 0);
    td.textContent = 'Belum ada data';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  rows.forEach((row) => {
    const tr = document.createElement('tr');

    columns.forEach((column) => {
      const td = document.createElement('td');
      if (column.badge) {
        const value = String(row[column.key] ?? '');
        td.innerHTML = `<span class="badge ${escapeHtml(value)}">${escapeHtml(value || '-')}</span>`;
      } else if (column.html) {
        td.innerHTML = column.html(row);
      } else {
        td.textContent = column.render ? column.render(row) : row[column.key] ?? '';
      }
      tr.appendChild(td);
    });

    if (actions.length) {
      const td = document.createElement('td');
      td.className = 'actions';
      actions.forEach((action) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = action.label;
        if (action.className) button.className = action.className;
        button.addEventListener('click', () => action.run(row));
        td.appendChild(button);
      });
      tr.appendChild(td);
    }

    tbody.appendChild(tr);
  });
}

function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modal-form').onsubmit = null;
}

function openForm(title, fields, values, onSubmit) {
  $('#modal-title').textContent = title;
  const form = $('#modal-form');
  form.innerHTML = '';

  fields.forEach((field) => {
    const label = document.createElement('label');
    label.textContent = field.label;

    let input;
    if (field.type === 'select') {
      input = document.createElement('select');
      (field.options || []).forEach((option) => {
        const item = document.createElement('option');
        item.value = option.value;
        item.textContent = option.label;
        input.appendChild(item);
      });
    } else if (field.type === 'textarea') {
      input = document.createElement('textarea');
    } else {
      input = document.createElement('input');
      input.type = field.type || 'text';
      if (field.step) input.step = field.step;
      if (field.placeholder) input.placeholder = field.placeholder;
    }

    input.name = field.name;
    input.required = !!field.required;
    const value = values?.[field.name];
    if (value !== undefined && value !== null) {
      if (field.type === 'checkbox') input.checked = Boolean(value);
      else if (field.type === 'datetime-local') input.value = toLocalInput(value);
      else input.value = String(value);
    }

    label.appendChild(input);
    form.appendChild(label);
  });

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Simpan';
  actions.appendChild(submit);
  form.appendChild(actions);

  $('#modal').classList.remove('hidden');

  form.onsubmit = async (event) => {
    event.preventDefault();
    const data = {};
    fields.forEach((field) => {
      const element = form.elements[field.name];
      if (field.type === 'number') {
        data[field.name] = element.value === '' ? null : Number(element.value);
      } else if (field.type === 'checkbox') {
        data[field.name] = element.checked;
      } else if (field.nullable && element.value === '') {
        data[field.name] = null;
      } else {
        data[field.name] = element.value;
      }
    });

    try {
      await onSubmit(data);
      closeModal();
      showToast('Perubahan tersimpan');
    } catch (error) {
      showToast(error.message, true);
    }
  };
}

async function loadMeta() {
  const [routers, plans] = await Promise.all([api('/routers'), api('/plans')]);
  state.routers = routers;
  state.plans = plans;
}

function logout() {
  state.token = '';
  state.admin = null;
  localStorage.removeItem('billing_token');
  $('#app-screen').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
}

async function enterApp() {
  $('#login-screen').classList.add('hidden');
  $('#public-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');

  try {
    const me = await api('/auth/me');
    state.admin = me.admin;
    $('#admin-name').textContent = me.admin.username;
    await loadMeta();
    showSection('dashboard');
  } catch (error) {
    showToast(error.message, true);
  }
}

function showSection(name) {
  document.querySelectorAll('.section').forEach((section) => section.classList.add('hidden'));
  const section = document.getElementById(`section-${name}`);
  if (section) section.classList.remove('hidden');

  document.querySelectorAll('nav button').forEach((button) => {
    button.classList.toggle('active', button.dataset.section === name);
  });

  const loaders = {
    dashboard: loadDashboard,
    customers: loadCustomers,
    payments: loadPayments,
    plans: loadPlans,
    routers: loadRouters,
    logs: loadLogs,
  };

  if (loaders[name]) loaders[name]().catch((error) => showToast(error.message, true));
}

async function loadDashboard() {
  const data = await api('/dashboard');
  const cards = [
    ['Total pelanggan', data.summary.totalCustomers],
    ['Aktif', data.summary.activeCustomers],
    ['Expired', data.summary.expiredCustomers],
    ['Pending bayar', data.summary.pendingPayments],
    ['Pendapatan bulan ini', `Rp ${fmtMoney(data.summary.revenueThisMonth)}`],
  ];

  const grid = $('#stats');
  grid.innerHTML = '';
  cards.forEach(([label, value]) => {
    const div = document.createElement('div');
    div.className = 'stat';
    const span = document.createElement('span');
    span.textContent = label;
    const strong = document.createElement('strong');
    strong.textContent = value;
    div.append(span, strong);
    grid.appendChild(div);
  });

  renderTable('#expiring-table', [
    { key: 'code', label: 'Kode' },
    { key: 'name', label: 'Nama' },
    { key: 'plan', label: 'Paket', render: (row) => row.plan?.name || '-' },
    { key: 'activeUntil', label: 'Aktif s/d', render: (row) => fmtDate(row.activeUntil) },
  ], data.expiringSoon);

  renderTable('#recent-payment-table', [
    { key: 'id', label: 'ID' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'amount', label: 'Jumlah', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'status', label: 'Status', badge: true },
    { key: 'paidAt', label: 'Waktu bayar', render: (row) => fmtDate(row.paidAt) },
  ], data.recentPayments);
}

function customerForm(row) {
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

  openForm(row ? `Edit pelanggan ${row.code}` : 'Tambah pelanggan', fields, values, async (data) => {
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

async function loadCustomers() {
  const search = $('#customer-search').value.trim();
  const data = await api(`/customers?search=${encodeURIComponent(search)}&limit=100`);

  renderTable('#customers-table', [
    { key: 'code', label: 'Kode' },
    { key: 'name', label: 'Nama' },
    { key: 'ipAddress', label: 'IP' },
    { key: 'router', label: 'Router', render: (row) => row.router?.name || '-' },
    { key: 'plan', label: 'Paket', render: (row) => row.plan?.name || '-' },
    { key: 'status', label: 'Status', badge: true },
    { key: 'activeUntil', label: 'Aktif s/d', render: (row) => fmtDate(row.activeUntil) },
  ], data.data, [
    {
      label: 'Sinkron',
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
      className: 'ok',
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
      label: 'Suspend',
      className: 'danger',
      run: async (row) => {
        if (!confirm(`Nonaktifkan ${row.code}?`)) return;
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
      run: (row) => customerForm(row),
    },
    {
      label: 'Hapus',
      className: 'danger',
      run: async (row) => {
        if (!confirm(`Hapus pelanggan ${row.code}?`)) return;
        try {
          await api(`/customers/${row.id}`, { method: 'DELETE' });
          await loadCustomers();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    },
  ]);
}

function planForm(row) {
  const fields = [
    { name: 'name', label: 'Nama paket', required: true },
    { name: 'price', label: 'Harga (Rp)', type: 'number', step: '1000', required: true },
    { name: 'durationDays', label: 'Masa aktif (hari)', type: 'number', required: true },
    { name: 'maxLimit', label: 'Max limit (mis. 10M/20M)', required: true },
    { name: 'burstLimit', label: 'Burst limit' },
    { name: 'burstThreshold', label: 'Burst threshold' },
    { name: 'burstTime', label: 'Burst time' },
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

  openForm(row ? `Edit paket ${row.name}` : 'Tambah paket', fields, values, async (data) => {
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

async function loadPlans() {
  const data = await api('/plans');
  renderTable('#plans-table', [
    { key: 'name', label: 'Nama' },
    { key: 'price', label: 'Harga', render: (row) => `Rp ${fmtMoney(row.price)}` },
    { key: 'durationDays', label: 'Masa aktif', render: (row) => `${row.durationDays} hari` },
    { key: 'maxLimit', label: 'Max limit' },
    { key: 'router', label: 'Router', render: (row) => row.router?.name || 'Semua' },
  ], data, [
    { label: 'Edit', run: (row) => planForm(row) },
    {
      label: 'Hapus',
      className: 'danger',
      run: async (row) => {
        if (!confirm(`Hapus paket ${row.name}?`)) return;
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

function routerForm(row) {
  const fields = [
    { name: 'name', label: 'Nama router', required: true },
    { name: 'host', label: 'Host / IP', required: true },
    { name: 'port', label: 'Port API', type: 'number', required: true },
    { name: 'user', label: 'User API', required: true },
    {
      name: 'password',
      label: row ? 'Password API (kosongkan jika tidak diubah)' : 'Password API',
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
    port: row?.port ?? 8728,
    password: '',
    activeList: row?.activeList ?? 'billing-active',
    expiredList: row?.expiredList ?? 'billing-expired',
    queuePrefix: row?.queuePrefix ?? 'bill-',
    rejectUnauthorized: row ? row.rejectUnauthorized : false,
  };

  openForm(row ? `Edit router ${row.name}` : 'Tambah router', fields, values, async (data) => {
    const payload = { ...data, port: Number(data.port) };
    if (row && !payload.password) delete payload.password;
    if (row) await api(`/routers/${row.id}`, { method: 'PUT', body: payload });
    else await api('/routers', { method: 'POST', body: payload });
    await loadMeta();
    await loadRouters();
  });
}

async function loadRouters() {
  const data = await api('/routers');
  renderTable('#routers-table', [
    { key: 'name', label: 'Nama' },
    { key: 'host', label: 'Host' },
    { key: 'port', label: 'Port' },
    { key: 'useTls', label: 'TLS', render: (row) => (row.useTls ? 'Ya' : 'Tidak') },
    { key: 'status', label: 'Status', badge: true },
  ], data, [
    {
      label: 'Test',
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
    { label: 'Edit', run: (row) => routerForm(row) },
    {
      label: 'Hapus',
      className: 'danger',
      run: async (row) => {
        if (!confirm(`Hapus router ${row.name}?`)) return;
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

async function loadPayments() {
  const status = $('#payment-filter').value;
  const data = await api(`/payments?status=${encodeURIComponent(status)}&limit=100`);

  const actions = [
    {
      label: 'Bukti',
      run: (row) => {
        if (!row.proofPath) return showToast('Tidak ada bukti bayar', true);
        window.open(row.proofPath, '_blank');
      },
    },
  ];

  if (status !== 'APPROVED' && status !== 'REJECTED') {
    actions.push({
      label: 'Approve',
      className: 'ok',
      run: async (row) => {
        if (!confirm(`Setujui pembayaran #${row.id}?`)) return;
        try {
          const result = await api(`/payments/${row.id}/approve`, { method: 'POST' });
          showToast(result.syncError ? `Disetujui, tapi sinkron gagal: ${result.syncError}` : 'Disetujui & router tersinkron', !!result.syncError);
          await loadPayments();
        } catch (error) {
          showToast(error.message, true);
        }
      },
    });
    actions.push({
      label: 'Tolak',
      className: 'danger',
      run: (row) => {
        openForm(`Tolak pembayaran #${row.id}`, [
          { name: 'reason', label: 'Alasan penolakan', type: 'textarea' },
        ], {}, async (data) => {
          await api(`/payments/${row.id}/reject`, { method: 'POST', body: data });
          await loadPayments();
        });
      },
    });
  }

  renderTable('#payments-table', [
    { key: 'id', label: 'ID' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'amount', label: 'Jumlah', render: (row) => `Rp ${fmtMoney(row.amount)}` },
    { key: 'method', label: 'Metode' },
    { key: 'status', label: 'Status', badge: true },
    { key: 'paidAt', label: 'Waktu bayar', render: (row) => fmtDate(row.paidAt) },
  ], data.data, actions);
}

async function loadLogs() {
  const data = await api('/audit-logs?limit=100');
  renderTable('#logs-table', [
    { key: 'createdAt', label: 'Waktu', render: (row) => fmtDate(row.createdAt) },
    { key: 'action', label: 'Aksi' },
    { key: 'actor', label: 'Aktor' },
    { key: 'customer', label: 'Pelanggan', render: (row) => row.customer?.code || '-' },
    { key: 'detail', label: 'Detail' },
  ], data);
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  const form = new FormData(event.currentTarget);
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { username: form.get('username'), password: form.get('password') },
    });
    state.token = data.token;
    state.admin = data.admin;
    localStorage.setItem('billing_token', data.token);
    await enterApp();
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
});

$('#logout').addEventListener('click', logout);
$('#modal-cancel').addEventListener('click', closeModal);

$('#show-public').addEventListener('click', () => {
  $('#login-screen').classList.add('hidden');
  $('#public-screen').classList.remove('hidden');
});

$('#back-login').addEventListener('click', () => {
  $('#public-screen').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
});

$('#public-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = new FormData(form);
  try {
    const response = await fetch('/api/public/payments', { method: 'POST', body: payload });
    const json = await response.json();
    if (!response.ok) throw new Error(json.message || 'Gagal mengirim bukti bayar');
    showToast('Bukti bayar diterima. Menunggu verifikasi admin.');
    form.reset();
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelectorAll('nav button').forEach((button) => {
  button.addEventListener('click', () => showSection(button.dataset.section));
});

$('#customer-add').addEventListener('click', () => customerForm(null));
$('#customer-reload').addEventListener('click', () => loadCustomers().catch((e) => showToast(e.message, true)));
$('#customer-search').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') loadCustomers().catch((e) => showToast(e.message, true));
});

$('#plan-add').addEventListener('click', () => planForm(null));
$('#router-add').addEventListener('click', () => routerForm(null));
$('#payment-reload').addEventListener('click', () => loadPayments().catch((e) => showToast(e.message, true)));
$('#payment-filter').addEventListener('change', () => loadPayments().catch((e) => showToast(e.message, true)));

if (state.token) enterApp();
