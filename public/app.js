const $ = (selector) => document.querySelector(selector);

const state = {
  token: localStorage.getItem('billing_token') || '',
  admin: null,
  routers: [],
  plans: [],
};

let trafficTimer = null;
const customerState = { page: 1 };

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));

function icon(name, label = '') {
  const svg = `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  return label ? `${svg}<span>${escapeHtml(label)}</span>` : svg;
}

const statusIcons = {
  ACTIVE: 'check',
  APPROVED: 'check',
  ONLINE: 'check',
  PENDING: 'alert',
  EXPIRED: 'alert',
  SUSPENDED: 'lock',
  REJECTED: 'x',
  OFFLINE: 'alert',
};

const fmtMoney = (value) => new Intl.NumberFormat('id-ID').format(Number(value || 0));

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
};

const fmtBits = (value) => {
  const bits = Number(value || 0);
  const units = ['bps', 'Kbps', 'Mbps', 'Gbps'];
  let index = 0;
  let amount = bits;
  while (amount >= 1000 && index < units.length - 1) {
    amount /= 1000;
    index += 1;
  }
  return `${amount.toFixed(amount >= 100 || index === 0 ? 0 : 1)} ${units[index]}`;
};

const fmtBytes = (value) => {
  const bytes = Number(value || 0);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = 0;
  let amount = bytes;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return `${amount.toFixed(amount >= 100 || index === 0 ? 0 : 1)} ${units[index]}`;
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
        const iconName = statusIcons[value] || 'activity';
        td.innerHTML = `<span class="badge ${escapeHtml(value)}">${icon(iconName)}${escapeHtml(value || '-')}</span>`;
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
        if (action.visible && !action.visible(row)) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = action.iconOnly
          ? icon(action.icon || 'check')
          : icon(action.icon || 'check', action.label);
        if (action.iconOnly) {
          button.title = action.label;
          button.setAttribute('aria-label', action.label);
          button.classList.add('icon-only');
        }
        if (action.className) button.className += ` ${action.className}`;
        button.addEventListener('click', () => action.run(row));
        td.appendChild(button);
      });
      tr.appendChild(td);
    }

    tbody.appendChild(tr);
  });
}

function renderStats(selector, cards) {
  const grid = $(selector);
  grid.innerHTML = '';
  cards.forEach((card) => {
    const div = document.createElement('div');
    div.className = 'stat';

    const text = document.createElement('div');
    const span = document.createElement('span');
    span.textContent = card.label;
    const strong = document.createElement('strong');
    strong.textContent = card.value;
    text.append(span, strong);

    const badge = document.createElement('div');
    badge.className = `stat-icon ${card.tone}`;
    badge.innerHTML = icon(card.icon);

    div.append(text, badge);
    grid.appendChild(div);
  });
}

function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modal-form').onsubmit = null;
  $('.modal-card').style.maxWidth = '';
}

function openForm(title, fields, values, onSubmit) {
  $('#modal-title').textContent = title;
  $('.modal-card').style.maxWidth = '';
  const form = $('#modal-form');
  form.innerHTML = '';

  fields.forEach((field) => {
    const label = document.createElement('label');
    const caption = document.createElement('span');
    caption.textContent = field.label;
    label.appendChild(caption);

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
  submit.innerHTML = icon('check', 'Simpan');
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

  const filter = $('#customer-router-filter');
  const selected = filter.value;
  filter.innerHTML = [
    '<option value="">Semua router</option>',
    ...routers.map((router) => `<option value="${router.id}">${escapeHtml(router.name)}</option>`),
  ].join('');
  filter.value = routers.some((router) => String(router.id) === selected) ? selected : '';
}

function logout() {
  stopTrafficPolling();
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

  if (name === 'dashboard') startTrafficPolling();
  else stopTrafficPolling();

  if (loaders[name]) loaders[name]().catch((error) => showToast(error.message, true));
}

async function loadDashboard() {
  const data = await api('/dashboard');
  const cards = [
    { label: 'Total pelanggan', value: data.summary.totalCustomers, icon: 'users', tone: '' },
    { label: 'Aktif', value: data.summary.activeCustomers, icon: 'check', tone: 'green' },
    { label: 'Expired', value: data.summary.expiredCustomers, icon: 'alert', tone: 'red' },
    { label: 'Pending bayar', value: data.summary.pendingPayments, icon: 'card', tone: 'amber' },
    { label: 'Pendapatan bulan ini', value: `Rp ${fmtMoney(data.summary.revenueThisMonth)}`, icon: 'wallet', tone: 'cyan' },
  ];

  renderStats('#stats', cards);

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

function rateCell(bps, maxBps, tone) {
  const value = Number(bps || 0);
  const limit = Number(maxBps || 0);
  const width = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;
  return `<div class="rate"><span>${fmtBits(value)}</span><div class="meter ${tone}"><i style="width:${width}%"></i></div></div>`;
}

async function loadTraffic(silent = false) {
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
      .flatMap((router) => router.topCustomers)
      .map((row, index) => ({ ...row, no: index + 1 }));

    renderTable('#traffic-table', [
      { key: 'no', label: 'No' },
      { key: 'name', label: 'Pelanggan', render: (row) => row.planName ? `${row.name} · ${row.planName}` : row.name },
      { key: 'ipAddress', label: 'IP' },
      { key: 'downloadBps', label: 'Download', html: (row) => rateCell(row.downloadBps, row.maxDownloadBps, '') },
      { key: 'uploadBps', label: 'Upload', html: (row) => rateCell(row.uploadBps, row.maxUploadBps, 'up') },
      { key: 'status', label: 'Status', badge: true },
    ], topCustomers);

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

function startTrafficPolling() {
  stopTrafficPolling();
  loadTraffic(true);
  trafficTimer = setInterval(() => {
    const section = document.getElementById('section-dashboard');
    if (section && !section.classList.contains('hidden')) loadTraffic(true);
  }, 5000);
}

function stopTrafficPolling() {
  if (trafficTimer) clearInterval(trafficTimer);
  trafficTimer = null;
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
  const params = new URLSearchParams();
  const search = $('#customer-search').value.trim();
  const status = $('#customer-status-filter').value;
  const routerId = $('#customer-router-filter').value;

  if (search) params.set('search', search);
  if (status) params.set('status', status);
  if (routerId) params.set('routerId', routerId);
  params.set('page', String(customerState.page));
  params.set('limit', $('#customer-limit').value);

  const [data, stats] = await Promise.all([
    api(`/customers?${params.toString()}`),
    api('/customers/stats'),
  ]);

  renderStats('#customer-stats', [
    { label: 'Total pelanggan', value: stats.total, icon: 'users', tone: '' },
    { label: 'Active', value: stats.ACTIVE, icon: 'check', tone: 'green' },
    { label: 'Pending', value: stats.PENDING, icon: 'alert', tone: 'amber' },
    { label: 'Suspended', value: stats.SUSPENDED, icon: 'lock', tone: 'red' },
    { label: 'Expired', value: stats.EXPIRED, icon: 'calendar', tone: 'cyan' },
  ]);

  const rows = data.data.map((row, index) => ({
    ...row,
    no: (data.page - 1) * data.limit + index + 1,
  }));

  renderTable('#customers-table', [
    { key: 'no', label: 'No' },
    {
      key: 'name',
      label: 'Pelanggan',
      html: (row) => `<div class="cell-main">${escapeHtml(row.name)}</div>${row.phone ? `<div class="cell-sub">${escapeHtml(row.phone)}</div>` : ''}`,
    },
    {
      key: 'ipAddress',
      label: 'IP / MAC',
      html: (row) => `<div class="cell-main">${escapeHtml(row.ipAddress)}</div>${row.macAddress ? `<div class="cell-sub">MAC ${escapeHtml(row.macAddress)}</div>` : ''}`,
    },
    { key: 'router', label: 'Router', render: (row) => row.router?.name || '-' },
    { key: 'plan', label: 'Paket', render: (row) => row.plan?.name || '-' },
    { key: 'status', label: 'Status', badge: true },
    { key: 'activeUntil', label: 'Aktif s/d', render: (row) => fmtDate(row.activeUntil) },
  ], rows, [
    {
      label: 'Sinkron',
      icon: 'refresh',
      iconOnly: true,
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
      icon: 'check',
      className: 'ok',
      iconOnly: true,
      visible: (row) => row.status !== 'ACTIVE',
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
      icon: 'lock',
      className: 'danger',
      iconOnly: true,
      visible: (row) => row.status === 'ACTIVE',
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
      icon: 'edit',
      iconOnly: true,
      run: (row) => customerForm(row),
    },
    {
      label: 'Hapus',
      icon: 'trash',
      className: 'danger',
      iconOnly: true,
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

  const start = data.total === 0 ? 0 : (data.page - 1) * data.limit + 1;
  const end = Math.min(data.page * data.limit, data.total);
  $('#customer-page-info').textContent =
    `${start}–${end} dari ${data.total} pelanggan · halaman ${data.page}`;
  $('#customer-prev').disabled = data.page <= 1;
  $('#customer-next').disabled = end >= data.total;
  customerState.page = data.page;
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
    { label: 'Edit', icon: 'edit', run: (row) => planForm(row) },
    {
      label: 'Hapus',
      icon: 'trash',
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

async function openImport(router) {
  showToast('Membaca queue dari router...');
  let preview;
  try {
    preview = await api(`/routers/${router.id}/import/preview`);
  } catch (error) {
    showToast(error.message, true);
    return;
  }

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
    const button = event.target.closest('[data-import]');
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
  submit.innerHTML = icon('download', 'Import terpilih');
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
      closeModal();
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
    { label: 'Import', icon: 'download', run: (row) => openImport(row) },
    { label: 'Edit', icon: 'edit', run: (row) => routerForm(row) },
    {
      label: 'Hapus',
      icon: 'trash',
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
      icon: 'eye',
      run: (row) => {
        if (!row.proofPath) return showToast('Tidak ada bukti bayar', true);
        window.open(row.proofPath, '_blank');
      },
    },
  ];

  if (status !== 'APPROVED' && status !== 'REJECTED') {
    actions.push({
      label: 'Approve',
      icon: 'check',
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
      icon: 'x',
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

function reloadCustomers(resetPage = false) {
  if (resetPage) customerState.page = 1;
  loadCustomers().catch((e) => showToast(e.message, true));
}

$('#customer-add').addEventListener('click', () => customerForm(null));
$('#customer-reload').addEventListener('click', () => reloadCustomers());
$('#customer-search').addEventListener('input', () => {
  customerState.page = 1;
});
$('#customer-search').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') reloadCustomers();
});
['#customer-status-filter', '#customer-router-filter', '#customer-limit'].forEach((selector) => {
  $(selector).addEventListener('change', () => reloadCustomers(true));
});
$('#customer-prev').addEventListener('click', () => {
  if (customerState.page > 1) {
    customerState.page -= 1;
    reloadCustomers();
  }
});
$('#customer-next').addEventListener('click', () => {
  customerState.page += 1;
  reloadCustomers();
});

$('#plan-add').addEventListener('click', () => planForm(null));
$('#router-add').addEventListener('click', () => routerForm(null));
$('#payment-reload').addEventListener('click', () => loadPayments().catch((e) => showToast(e.message, true)));
$('#payment-filter').addEventListener('change', () => loadPayments().catch((e) => showToast(e.message, true)));
$('#traffic-reload').addEventListener('click', () => loadTraffic());

if (state.token) enterApp();
