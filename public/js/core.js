export const $ = (selector) => document.querySelector(selector);

export const state = {
  token: localStorage.getItem('billing_token') || '',
  admin: null,
  routers: [],
  plans: [],
};

export const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));

/** Decode entitas HTML sekali sebelum dipakai sebagai teks (textContent). */
export const asText = (value) => {
  const node = document.createElement('textarea');
  node.innerHTML = String(value ?? '');
  return node.value;
};

export function icon(name, label = '') {
  const svg = `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  return label ? `${svg}<span>${escapeHtml(label)}</span>` : svg;
}

export const statusIcons = {
  ACTIVE: 'check',
  APPROVED: 'check',
  ONLINE: 'check',
  PENDING: 'alert',
  EXPIRED: 'alert',
  SUSPENDED: 'lock',
  REJECTED: 'x',
  OFFLINE: 'alert',
  LUNAS: 'check',
  JATUH_TEMPO: 'alert',
  BELUM_BAYAR: 'alert',
  TANPA_PAKET: 'x',
};

export const fmtMoney = (value) => new Intl.NumberFormat('id-ID').format(Number(value || 0));

export const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
};

export const fmtBits = (value) => {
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

export const fmtBytes = (value) => {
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

export const toLocalInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

export function showToast(message, isError = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast show${isError ? ' error' : ''}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.className = 'toast';
  }, 3200);
}

export function api(path, options = {}) {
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

  return fetch(`/api${path}`, { method, headers, body: payload })
    .then(async (response) => {
      let json = {};
      try {
        json = await response.json();
      } catch {
        json = {};
      }

      if (!response.ok) {
        if (response.status === 401 && state.token) logout();
        throw new Error(json.error || json.message || `Permintaan gagal (${response.status})`);
      }
      return json.data;
    });
}

export function renderTable(tableSelector, columns, rows, actions = []) {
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
    if (row.id !== undefined) tr.dataset.id = String(row.id);

    columns.forEach((column) => {
      const td = document.createElement('td');
      if (column.label) td.dataset.label = column.label;
    if (column.badge) {
        const raw = String(row[column.key] ?? '');
        const label = column.render ? String(column.render(row)) : raw;
        const iconName = statusIcons[raw] || 'activity';
        td.innerHTML = `<span class="badge ${escapeHtml(raw)}">${icon(iconName)}${escapeHtml(label || '-')}</span>`;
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
      td.dataset.label = 'Aksi';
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

export function renderStats(selector, cards) {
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
    if (card.sub) {
      const small = document.createElement('small');
      small.textContent = card.sub;
      text.appendChild(small);
    }

    const badge = document.createElement('div');
    badge.className = `stat-icon ${card.tone}`;
    badge.innerHTML = icon(card.icon);

    div.append(text, badge);
    grid.appendChild(div);
  });
}

export function setWarningBanner(selector, title, messages) {
  const target = $(selector);
  if (!target) return;
  if (!messages || !messages.length) {
    target.innerHTML = '';
    target.classList.add('hidden');
    return;
  }
  const items = messages.map((message) => `<li>${escapeHtml(message)}</li>`).join('');
  target.innerHTML = `
    <div class="alert-banner">
      <svg class="icon"><use href="#i-alert"></use></svg>
      <div><strong>${escapeHtml(title)}</strong><ul>${items}</ul></div>
    </div>
  `;
  target.classList.remove('hidden');
}

let modalDismiss = null;

function resetModal() {
  const dismiss = modalDismiss;
  modalDismiss = null;
  if (dismiss) dismiss(false);
  $('#modal-form').innerHTML = '';
  $('#modal-form').onsubmit = null;
  $('.modal-card').style.maxWidth = '';
}

export function closeModal() {
  $('#modal').classList.add('hidden');
  resetModal();
}

export function openForm(title, fields, values, onSubmit) {
  resetModal();
  $('#modal-title').textContent = asText(title);
  const form = $('#modal-form');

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

export function openContentModal(title, html, maxWidth = '') {
  resetModal();
  $('#modal-title').textContent = asText(title);
  $('.modal-card').style.maxWidth = maxWidth;
  $('#modal-form').innerHTML = html;
  $('#modal').classList.remove('hidden');
}

export function confirmDialog({ title = 'Konfirmasi', message = '', confirmLabel = 'Ya', danger = false } = {}) {
  return new Promise((resolve) => {
    resetModal();
    $('#modal-title').textContent = asText(title);

    const form = $('#modal-form');
    const paragraph = document.createElement('p');
    paragraph.className = 'confirm-dialog-message';
    paragraph.textContent = asText(message);
    form.appendChild(paragraph);

    const actions = document.createElement('div');
    actions.className = 'form-actions';
    const confirm = document.createElement('button');
    confirm.type = 'button';
    if (danger) confirm.className = 'danger';
    confirm.innerHTML = icon(danger ? 'trash' : 'check', confirmLabel);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ghost';
    cancel.innerHTML = icon('x', 'Batal');
    actions.append(confirm, cancel);
    form.appendChild(actions);

    $('#modal').classList.remove('hidden');

    const finish = (value) => {
      modalDismiss = null;
      closeModal();
      resolve(value);
    };
    modalDismiss = () => finish(false);
    confirm.addEventListener('click', () => finish(true));
    cancel.addEventListener('click', () => finish(false));
    confirm.focus();
  });
}

export async function loadMeta() {
  const [routers, plans] = await Promise.all([api('/routers'), api('/plans')]);
  state.routers = routers;
  state.plans = plans;

  const filter = $('#customer-router-filter');
  const selected = filter.value;
  filter.innerHTML = [
    '<option value="">Semua router</option>',
    ...routers.map((router) => `<option value="${escapeHtml(router.id)}">${escapeHtml(router.name)}</option>`),
  ].join('');
  filter.value = routers.some((router) => String(router.id) === selected) ? selected : '';
}

export function logout() {
  window.dispatchEvent(new CustomEvent('billing:logout'));
  state.token = '';
  state.admin = null;
  localStorage.removeItem('billing_token');
  $('#app-screen').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
}
