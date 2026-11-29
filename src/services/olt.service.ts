import { env } from '../config/env';
import { HttpError, httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import { logAudit } from './audit.service';

const ONU_LIST_PATH = '/onuAllPonOnuList.asp';
const LINK_PREFIX = 'oltLink:';
const ARRAY_RE = /var\s+onutable\s*=\s*new\s+Array\(([\s\S]*?)\);/i;
const TOKEN_RE = /'((?:\\.|[^'\\])*)'|(-?\d+(?:\.\d+)?)/g;

export type OpticalLevel = 'kuat' | 'bagus' | 'waspada' | 'lemah' | 'kritis' | 'offline';

type RawOnu = {
  id: string;
  name: string;
  mac: string;
  status: string;
  version: string;
  chipId: string;
  ports: number;
  temperatureC: number;
  rxDbm: number;
  txDbm: number;
  uptimeSeconds: number;
  offlineCount: number;
  dyingGasp: boolean;
  rtt: number;
  registerTime: string;
  deregisterTime: string;
};

type OltCustomer = {
  id: number;
  code: string;
  name: string;
  status: string;
  ipAddress: string;
  phone: string | null;
  planName: string | null;
};

export type OltCustomerMatch = OltCustomer & {
  score: number;
  ambiguous: boolean;
};

export type OltOnu = RawOnu & {
  pon: string;
  distanceM: number;
  online: boolean;
  optical: {
    level: OpticalLevel;
    label: string;
    tone: string;
  };
  customer: OltCustomerMatch | null;
  candidates: OltCustomerMatch[];
  linkedManually: boolean;
  blocked: boolean;
};

export type OltSummary = {
  generatedAt: string;
  source: string;
  customers: Array<Pick<OltCustomer, 'id' | 'code' | 'name' | 'status'>>;
  total: number;
  online: number;
  offline: number;
  linked: number;
  unlinked: number;
  ponPorts: number;
  levels: Record<OpticalLevel, number>;
  onus: OltOnu[];
};

let cache: { at: number; data: OltSummary } | null = null;
let pending: Promise<OltSummary> | null = null;

function asNumber(value: string | number | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function unescapeValue(value: string): string {
  return value.replace(/\\(['\\])/g, '$1').replace(/\\n/g, '\n');
}

/** Parser untuk `var onutable=new Array(...)` pada GoAhead EPON Web GUI. */
export function parseOnuTable(html: string): RawOnu[] {
  const array = ARRAY_RE.exec(html)?.[1];
  if (!array) throw httpError.badRequest('Halaman ONU OLT tidak dikenali');

  const values: Array<string | number> = [];
  for (const match of array.matchAll(TOKEN_RE)) {
    if (match[1] !== undefined) values.push(unescapeValue(match[1]));
    else if (match[2] !== undefined) values.push(Number(match[2]));
  }

  const rows: RawOnu[] = [];
  for (let index = 0; index + 17 < values.length; index += 18) {
    const value = values.slice(index, index + 18);
    const id = String(value[0] ?? '').trim();
    if (!id) continue;
    rows.push({
      id,
      name: String(value[1] ?? '').trim(),
      mac: String(value[2] ?? '').trim(),
      status: String(value[3] ?? '').trim(),
      version: String(value[4] ?? '').trim(),
      chipId: String(value[5] ?? '').trim(),
      ports: asNumber(value[6] as number | undefined),
      temperatureC: asNumber(value[7] as number | undefined),
      rxDbm: asNumber(value[11] as number | undefined),
      txDbm: asNumber(value[10] as number | undefined),
      uptimeSeconds: asNumber(value[12] as number | undefined),
      offlineCount: asNumber(value[13] as number | undefined),
      dyingGasp: asNumber(value[14] as number | undefined) === 1,
      rtt: asNumber(value[15] as number | undefined),
      registerTime: String(value[16] ?? '').trim(),
      deregisterTime: String(value[17] ?? '').trim(),
    });
  }

  if (!rows.length) throw httpError.badRequest('OLT tidak mengembalikan data ONU');
  return rows;
}

export function classifyOptical(rxDbm: number, online: boolean): OltOnu['optical'] {
  if (!online) return { level: 'offline', label: 'Offline', tone: 'slate' };
  if (rxDbm >= -8) return { level: 'kuat', label: 'Sangat kuat', tone: 'warn' };
  if (rxDbm >= -21) return { level: 'bagus', label: 'Bagus', tone: 'ok' };
  if (rxDbm >= -24) return { level: 'waspada', label: 'Waspada', tone: 'warn' };
  if (rxDbm >= -27) return { level: 'lemah', label: 'Lemah', tone: 'warn' };
  return { level: 'kritis', label: 'Kritis', tone: 'danger' };
}

export function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function tokenize(value: string): string[] {
  return String(value || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
}

function similarity(raw: RawOnu, customer: OltCustomer): number {
  const onuName = normalizeText(raw.name);
  const customerName = normalizeText(customer.name);
  const customerCode = normalizeText(customer.code);
  if (onuName.length < 3) return 0;

  if (onuName === customerName) return 100;
  if (customerCode && onuName === customerCode) return 98;

  let score = 0;
  if (customerName && (onuName.includes(customerName) || customerName.includes(onuName))) {
    const ratio = Math.min(onuName.length, customerName.length) / Math.max(onuName.length, customerName.length);
    score = 70 + ratio * 20;
  }

  const onuTokens = tokenize(raw.name);
  const customerTokens = [...tokenize(customer.name), ...tokenize(customer.code)];
  const overlap = onuTokens.filter((token) => customerTokens.includes(token));
  if (overlap.length) {
    const union = new Set([...onuTokens, ...customerTokens]);
    score = Math.max(score, 50 + (overlap.length / union.size) * 35 + Math.min(overlap.length, 3) * 3);
  }

  return Math.min(100, Math.round(score));
}

export function matchCustomer(
  raw: RawOnu,
  customers: OltCustomer[],
): { best: OltCustomerMatch | null; candidates: OltCustomerMatch[] } {
  const scored = customers
    .map((customer) => ({ customer, score: similarity(raw, customer) }))
    .filter((item) => item.score >= 65)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return { best: null, candidates: [] };

  const best = scored[0];
  const next = scored[1];
  const ambiguous = Boolean(next && next.customer.id !== best.customer.id && best.score - next.score < 8);

  const toMatch = (item: (typeof scored)[number]): OltCustomerMatch => ({
    ...item.customer,
    score: item.score,
    ambiguous,
  });

  return { best: toMatch(best), candidates: scored.slice(0, 3).map(toMatch) };
}

async function fetchOnuHtml(): Promise<string> {
  if (!env.OLT_USERNAME || !env.OLT_PASSWORD) {
    throw httpError.badRequest('Kredensial OLT belum diisi di pengaturan server');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.OLT_REQUEST_TIMEOUT_MS);
  const base = env.OLT_BASE_URL.replace(/\/+$/, '');
  const auth = Buffer.from(`${env.OLT_USERNAME}:${env.OLT_PASSWORD}`).toString('base64');

  try {
    const response = await fetch(`${base}${ONU_LIST_PATH}`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401) throw httpError.badRequest('Login OLT ditolak. Cek username/password OLT.');
      throw httpError.badRequest(`OLT mengembalikan HTTP ${response.status}`);
    }
    return await response.text();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw httpError.badRequest(`Gagal menghubungi OLT: ${message}`);
  } finally {
    clearTimeout(timer);
  }
}

async function loadCustomers(): Promise<OltCustomer[]> {
  const rows = await prisma.customer.findMany({
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
      ipAddress: true,
      phone: true,
      plan: { select: { name: true } },
    },
    orderBy: { id: 'desc' },
  });
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status,
    ipAddress: row.ipAddress,
    phone: row.phone,
    planName: row.plan?.name ?? null,
  }));
}

async function loadLinks(): Promise<Map<string, number>> {
  const rows = await prisma.setting.findMany({
    where: { key: { startsWith: LINK_PREFIX } },
    select: { key: true, value: true },
  });
  const links = new Map<string, number>();
  for (const row of rows) {
    const customerId = Number(row.value);
    if (Number.isInteger(customerId) && customerId >= 0) {
      links.set(row.key.slice(LINK_PREFIX.length), customerId);
    }
  }
  return links;
}

async function buildSummary(): Promise<OltSummary> {
  const [html, customers, links] = await Promise.all([
    fetchOnuHtml(),
    loadCustomers(),
    loadLinks(),
  ]);

  const raw = parseOnuTable(html);
  const customerById = new Map(customers.map((customer) => [customer.id, customer]));
  const onus: OltOnu[] = raw.map((row) => {
    const online = row.status.toLowerCase() === 'up';
    const hasLink = links.has(row.id);
    const linkedId = links.get(row.id);
    const linkedCustomer = linkedId ? customerById.get(linkedId) : undefined;
    const blocked = hasLink && linkedId === 0;
    const auto = linkedCustomer || blocked ? null : matchCustomer(row, customers);
    const customer: OltCustomerMatch | null = linkedCustomer
      ? { ...linkedCustomer, score: 100, ambiguous: false }
      : auto?.best ?? null;

    return {
      ...row,
      pon: row.id.split(':')[0] || '-',
      distanceM: Math.max(0, Math.round(row.temperatureC * 1.6393)),
      online,
      optical: classifyOptical(row.rxDbm, online),
      customer,
      candidates: linkedCustomer || blocked ? [] : auto?.candidates ?? [],
      linkedManually: Boolean(linkedCustomer),
      blocked,
    };
  });

  onus.sort((a, b) => {
    if (a.online !== b.online) return a.online ? 1 : -1;
    return a.rxDbm - b.rxDbm;
  });

  const levels: Record<OpticalLevel, number> = {
    kuat: 0,
    bagus: 0,
    waspada: 0,
    lemah: 0,
    kritis: 0,
    offline: 0,
  };
  for (const onu of onus) levels[onu.optical.level] += 1;

  return {
    generatedAt: new Date().toISOString(),
    source: env.OLT_BASE_URL.replace(/\/+$/, ''),
    customers: customers.map(({ id, code, name, status }) => ({ id, code, name, status })),
    total: onus.length,
    online: onus.filter((onu) => onu.online).length,
    offline: onus.filter((onu) => !onu.online).length,
    linked: onus.filter((onu) => onu.customer).length,
    unlinked: onus.filter((onu) => !onu.customer).length,
    ponPorts: new Set(onus.map((onu) => onu.pon)).size,
    levels,
    onus,
  };
}

export async function getOltSummary(force = false): Promise<OltSummary> {
  const fresh = cache && Date.now() - cache.at < env.OLT_CACHE_MS;
  if (!force && fresh && cache) return cache.data;
  if (pending) return pending;

  pending = buildSummary()
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      pending = null;
    });

  return pending;
}

export async function updateOltLink(
  onuId: string,
  customerId: number | null,
  actor: string,
): Promise<void> {
  const summary = await getOltSummary();
  const onu = summary.onus.find((item) => item.id === onuId);
  if (!onu) throw httpError.notFound('ONU tidak ditemukan di OLT');

  const key = `${LINK_PREFIX}${onuId}`;
  if (customerId === null) {
    await prisma.setting.deleteMany({ where: { key } });
  } else {
    if (customerId > 0) {
      const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { code: true } });
      if (!customer) throw httpError.notFound('Pelanggan tidak ditemukan');
    }
    await prisma.setting.upsert({
      where: { key },
      update: { value: String(customerId) },
      create: { key, value: String(customerId) },
    });
  }
  cache = null;

  const detail =
    customerId === null
      ? 'kembali ke pencocokan otomatis'
      : customerId === 0
        ? 'ditandai tidak terhubung'
        : `pelanggan #${customerId}`;
  await logAudit({
    action: customerId === null ? 'OLT_UNLINK' : 'OLT_LINK',
    entity: 'OltOnu',
    actor,
    detail: `${onuId} → ${detail}`,
    customerId: customerId && customerId > 0 ? customerId : undefined,
  });
}
