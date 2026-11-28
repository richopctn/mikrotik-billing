import {
  $, api, closeModal, loadMeta, logout, showToast, state,
} from './core.js';
import { initCustomers, loadCustomers } from './customers.js';
import { loadDashboard } from './dashboard.js?v=20261128g';
import { initPayments, loadPayments } from './payments.js?v=20261128i';
import { planForm, loadPlans } from './plans.js';
import { routerForm, loadRouters } from './routers.js';
import { loadLogs, initAudit } from './audit.js';
import { initInvoices, loadInvoices } from './invoices.js';
import { initReports, loadReport } from './reports.js';
import { initBackups, loadBackups } from './backups.js';
import { initSettings, loadSettings } from './settings.js';
import { initAdmins, loadAdmins } from './admins.js';
import { loadTraffic, loadTrafficHistory, startTrafficPolling, stopTrafficPolling } from './traffic.js';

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
    invoices: loadInvoices,
    reports: loadReport,
    backups: loadBackups,
    settings: loadSettings,
    admins: loadAdmins,
    logs: loadLogs,
  };

  if (name === 'dashboard') startTrafficPolling();
  else stopTrafficPolling();

  if (loaders[name]) loaders[name]().catch((error) => showToast(error.message, true));
}

async function enterApp() {
  $('#login-screen').classList.add('hidden');
  $('#public-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');

  try {
    const me = await api('/auth/me');
    state.admin = me.admin;
    $('#admin-name').textContent = me.admin?.username || '';
    await loadMeta();
    showSection('dashboard');
  } catch (error) {
    showToast(error.message, true);
  }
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
$('#modal').addEventListener('click', (event) => {
  if (event.target instanceof HTMLElement && event.target.id === 'modal') closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal();
});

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

$('#plan-add').addEventListener('click', () => planForm(null));
$('#router-add').addEventListener('click', () => routerForm(null));
$('#traffic-reload').addEventListener('click', () => {
  loadTraffic();
  loadTrafficHistory();
});

/* ---------- Mode terang / gelap ---------- */
const THEME_KEY = 'billing_theme';

function applyTheme(theme, persist = true) {
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* abaikan jika penyimpanan diblokir */ }
  }
  document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    const use = button.querySelector('use');
    if (use) use.setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
    const label = button.querySelector('.theme-label');
    if (label) label.textContent = theme === 'dark' ? 'Terang' : 'Gelap';
    const title = theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap';
    button.title = title;
    button.setAttribute('aria-label', title);
  });
}

document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
  button.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
});
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', false);

initCustomers();
initPayments();
initInvoices();
initReports();
initBackups();
initSettings();
initAdmins();
initAudit();

if (state.token) enterApp();
