import {
  $, api, closeModal, loadMeta, logout, showToast, state,
} from './core.js?v=20261129u';
import {
  initCustomers,
  loadCustomers,
  startCustomerPolling,
  stopCustomerPolling,
} from './customers.js?v=20261129u';
import { loadDashboard } from './dashboard.js?v=20261129u';
import { initPayments, loadPayments } from './payments.js?v=20261129u';
import { planForm, loadPlans } from './plans.js?v=20261129u';
import { routerForm, loadRouters } from './routers.js?v=20261129u';
import { loadLogs, initAudit } from './audit.js?v=20261129u';
import { initOlt, loadOlt, startOltPolling, stopOltPolling } from './olt.js?v=20261129u';
import { initInvoices, loadInvoices } from './invoices.js?v=20261129u';
import { initReports, loadReport } from './reports.js?v=20261129u';
import { initBackups, loadBackups } from './backups.js?v=20261129u';
import { initSettings, loadSettings } from './settings.js?v=20261129u';
import { initAdmins, loadAdmins } from './admins.js?v=20261129u';
import { loadTraffic, loadTrafficHistory, startTrafficPolling, stopTrafficPolling } from './traffic.js?v=20261129u';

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
    olt: loadOlt,
    reports: loadReport,
    backups: loadBackups,
    settings: loadSettings,
    admins: loadAdmins,
    logs: loadLogs,
  };

  if (name === 'dashboard' || name === 'traffic') startTrafficPolling();
  else stopTrafficPolling();
  if (name === 'olt') startOltPolling();
  else stopOltPolling();
  if (name === 'customers') startCustomerPolling();
  else stopCustomerPolling();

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

document.addEventListener('click', (event) => {
  const opener = event.target.closest('[data-open-section]');
  if (opener) showSection(opener.dataset.openSection);
});

$('#plan-add').addEventListener('click', () => planForm(null));
$('#plan-reload')?.addEventListener('click', () => loadPlans());
$('#router-add').addEventListener('click', () => routerForm(null));
$('#router-reload')?.addEventListener('click', () => loadRouters());
$('#traffic-reload').addEventListener('click', () => {
  loadTraffic();
  loadTrafficHistory();
});

initCustomers();
initOlt();
initPayments();
initInvoices();
initReports();
initBackups();
initSettings();
initAdmins();
initAudit();

if (state.token) enterApp();
