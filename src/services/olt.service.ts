import { env } from '../config/env';
import { HttpError, httpError } from '../lib/http-error';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { logAudit } from './audit.service';

const ONU_LIST_PATH = '/onuAllPonOnuList.asp';
const LINK_PREFIX = 'oltLink:';
const ARRAY_RE = /var\s+onutable\s*=\s*new\s+Array\(([\s\S]*?)\);/i;
const TOKEN_RE = /'((?:\\.|[^'\\])*)'|(-?\d+(?:\.\d+)?)/g;

export type OltSourceId = 'utama' | 'wora-wari';

export type OltSource = {
  id: OltSourceId;
  name: string;
  baseUrl: string;
  enabled: boolean;
};

export type OpticalLevel =
  | 'kuat'
  | 'bagus'
  | 'waspada'
  | 'lemah'
  | 'kritis'
  | 'tidak-dibaca'
  | 'offline';

type SourceConfig = {
  name: string;
  baseUrl: string;
  username: string;
  password: string;
};

const SOURCE_CONFIG: Record<OltSourceId, SourceConfig> = {
  utama: {
    name: env.OLT_NAME,
    baseUrl: env.OLT_BASE_URL,
    username: env.OLT_USERNAME,
    password: env.OLT_PASSWORD,
  },
  'wora-wari': {
    name: env.OLT2_NAME,
    baseUrl: env.OLT2_BASE_URL,
    username: env.OLT2_USERNAME,
    password: env.OLT2_PASSWORD,
  },
};

export const OLT_SOURCE_IDS = Object.keys(SOURCE_CONFIG) as OltSourceId[];

export function resolveOltSource(value: unknown): OltSourceId {
  if (value === undefined || value === null || value === '') return 'utama';
  if (typeof value === 'string' && (OLT_SOURCE_IDS as string[]).includes(value)) {
    return value as OltSourceId;
  }
  throw httpError.badRequest('OLT tidak dikenali');
}

export function listOltSources(): OltSource[] {
  return OLT_SOURCE_IDS.map((id) => {
    const config = SOURCE_CONFIG[id];
    return {
      id,
      name: config.name,
      baseUrl: config.baseUrl.replace(/\/+$/, ''),
      enabled: Boolean(config.username && config.password),
    };
  });
}

/** Kunci override manual. Format lama (`oltLink:<onuId>`) tetap dibaca sebagai OLT utama. */
export function linkKey(sourceId: OltSourceId, onuId: string): string {
  return `${LINK_PREFIX}${sourceId}:${onuId}`;
}

function parseLinkKey(key: string): { sourceId: OltSourceId; onuId: string } | null {
  if (!key.startsWith(LINK_PREFIX)) return null;
  const rest = key.slice(LINK_PREFIX.length);
  for (const id of OLT_SOURCE_IDS) {
    const prefix = `${id}:`;
    if (rest.startsWith(prefix)) {
      const onuId = rest.slice(prefix.length);
      return onuId ? { sourceId: id, onuId } : null;
    }
  }
  return rest ? { sourceId: 'utama', onuId: rest } : null;
}

export type RawOnu = {
  id: string;
  name: string;
  mac: string;
  status: string;
  version: string;
  chipId: string;
  ports: number;
  temperatureC: number | null;
  rxDbm: number | null;
  txDbm: number | null;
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
  distanceM: number | null;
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
  sourceId: OltSourceId;
  sourceName: string;
  sources: OltSource[];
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

export type OltConnectionInfo = {
  customerId: number;
  sourceId: OltSourceId;
  sourceName: string;
  onuId: string;
  onuName: string;
  online: boolean;
  rxDbm: number | null;
  detectedAt: string;
};

type ConnectionSource = {
  sourceId: OltSourceId;
  sourceName: string;
  generatedAt?: string;
  onus: Array<{
    id: string;
    name: string;
    online: boolean;
    rxDbm: number | null;
    customer: { id: number } | null;
  }>;
};

const caches = new Map<OltSourceId, { at: number; data: OltSummary }>();
const pending = new Map<OltSourceId, Promise<OltSummary>>();
const connectionsBySource = new Map<OltSourceId, Map<number, OltConnectionInfo>>();
let lastConnectionSyncAt: string | null = null;
const connectionFailures = new Map<OltSourceId, string>();

/** Gabungkan data tiap OLT. Kalau satu pelanggan punya ONU down, status DOWN yang menang. */
export function buildOltConnectionMap(
  sources: ConnectionSource[],
  detectedAt = new Date().toISOString(),
): Map<number, OltConnectionInfo> {
  const result = new Map<number, OltConnectionInfo>();
  for (const source of sources) {
    for (const onu of source.onus) {
      if (!onu.customer) continue;
      const info: OltConnectionInfo = {
        customerId: onu.customer.id,
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        onuId: onu.id,
        onuName: onu.name,
        online: onu.online,
        rxDbm: onu.rxDbm,
        detectedAt: source.generatedAt || detectedAt,
      };
      const current = result.get(info.customerId);
      if (!current || (current.online && !info.online)) result.set(info.customerId, info);
    }
  }
  return result;
}

function mergedConnections(): Map<number, OltConnectionInfo> {
  const sources: ConnectionSource[] = [...connectionsBySource.entries()].map(([sourceId, map]) => ({
    sourceId,
    sourceName: SOURCE_CONFIG[sourceId].name,
    onus: [...map.values()].map((info) => ({
      id: info.onuId,
      name: info.onuName,
      online: info.online,
      rxDbm: info.rxDbm,
      customer: { id: info.customerId },
    })),
  }));
  return buildOltConnectionMap(sources, lastConnectionSyncAt || undefined);
}

export function getOltConnection(customerId: number): OltConnectionInfo | null {
  return mergedConnections().get(customerId) ?? null;
}

export function getOltConnectionMap(): Map<number, OltConnectionInfo> {
  return mergedConnections();
}

export function getOltConnectionStats() {
  const all = [...mergedConnections().values()];
  return {
    linked: all.length,
    online: all.filter((info) => info.online).length,
    down: all.filter((info) => !info.online).length,
    lastSyncedAt: lastConnectionSyncAt,
  };
}

/** Nilai OLT bisa berupa `--`, `-inf`, atau teks lain. Kembalikan null agar tidak dibaca sebagai 0 dBm. */
function asNumber(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === '--' || value === '-inf' || value === 'inf') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asCount(value: string | number | undefined | null): number {
  return asNumber(value) ?? 0;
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
      ports: asCount(value[6] as number | undefined),
      temperatureC: asNumber(value[7] as number | undefined),
      rxDbm: asNumber(value[11] as number | undefined),
      txDbm: asNumber(value[10] as number | undefined),
      uptimeSeconds: asCount(value[12] as number | undefined),
      offlineCount: asCount(value[13] as number | undefined),
      dyingGasp: asCount(value[14] as number | undefined) === 1,
      rtt: asCount(value[15] as number | undefined),
      registerTime: String(value[16] ?? '').trim(),
      deregisterTime: String(value[17] ?? '').trim(),
    });
  }

  if (!rows.length) throw httpError.badRequest('OLT tidak mengembalikan data ONU');
  return rows;
}

export function classifyOptical(rxDbm: number | null, online: boolean): OltOnu['optical'] {
  if (!online) return { level: 'offline', label: 'Offline', tone: 'slate' };
  if (rxDbm === null) {
    return { level: 'tidak-dibaca', label: 'Tidak terbaca', tone: 'slate' };
  }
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

async function fetchOnuHtml(sourceId: OltSourceId): Promise<string> {
  const config = SOURCE_CONFIG[sourceId];
  if (!config.username || !config.password) {
    throw httpError.badRequest(`Kredensial ${config.name} belum diisi di pengaturan server`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.OLT_REQUEST_TIMEOUT_MS);
  const base = config.baseUrl.replace(/\/+$/, '');
  const auth = Buffer.from(`${config.username}:${config.password}`).toString('base64');

  try {
    const response = await fetch(`${base}${ONU_LIST_PATH}`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401) {
        throw httpError.badRequest(`Login ${config.name} ditolak. Cek username/password OLT.`);
      }
      throw httpError.badRequest(`${config.name} mengembalikan HTTP ${response.status}`);
    }
    return await response.text();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw httpError.badRequest(`Gagal menghubungi ${config.name}: ${message}`);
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

async function loadLinks(sourceId: OltSourceId): Promise<Map<string, number>> {
  const rows = await prisma.setting.findMany({
    where: { key: { startsWith: LINK_PREFIX } },
    select: { key: true, value: true },
  });
  const links = new Map<string, number>();
  for (const row of rows) {
    const customerId = Number(row.value);
    if (!Number.isInteger(customerId) || customerId < 0) continue;
    const parsed = parseLinkKey(row.key);
    if (parsed && parsed.sourceId === sourceId) links.set(parsed.onuId, customerId);
  }
  return links;
}

async function buildSummary(sourceId: OltSourceId): Promise<OltSummary> {
  const config = SOURCE_CONFIG[sourceId];
  const [html, customers, links] = await Promise.all([
    fetchOnuHtml(sourceId),
    loadCustomers(),
    loadLinks(sourceId),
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
      distanceM: row.temperatureC === null
        ? null
        : Math.max(0, Math.round(row.temperatureC * 1.6393)),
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
    const rxA = a.rxDbm;
    const rxB = b.rxDbm;
    if (rxA === null) return rxB === null ? a.name.localeCompare(b.name) : 1;
    if (rxB === null) return -1;
    return rxA - rxB;
  });

  const levels: Record<OpticalLevel, number> = {
    kuat: 0,
    bagus: 0,
    waspada: 0,
    lemah: 0,
    kritis: 0,
    'tidak-dibaca': 0,
    offline: 0,
  };
  for (const onu of onus) levels[onu.optical.level] += 1;

  return {
    generatedAt: new Date().toISOString(),
    source: config.baseUrl.replace(/\/+$/, ''),
    sourceId,
    sourceName: config.name,
    sources: listOltSources(),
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

export async function getOltSummary(source: unknown = 'utama', force = false): Promise<OltSummary> {
  const id = resolveOltSource(source);
  const cached = caches.get(id);
  if (!force && cached && Date.now() - cached.at < env.OLT_CACHE_MS) return cached.data;

  const existing = pending.get(id);
  if (existing) return existing;

  const task = buildSummary(id)
    .then((data) => {
      caches.set(id, { at: Date.now(), data });
      connectionsBySource.set(id, buildOltConnectionMap([data]));
      lastConnectionSyncAt = new Date().toISOString();
      if (connectionFailures.delete(id)) logger.info(`OLT ${data.sourceName} kembali terhubung`);
      return data;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (connectionFailures.get(id) !== message) {
        logger.warn(`Gagal sinkron status ${SOURCE_CONFIG[id].name}: ${message}`);
      }
      connectionFailures.set(id, message);
      throw error;
    })
    .finally(() => {
      pending.delete(id);
    });
  pending.set(id, task);
  return task;
}

/** Dipanggil job background: segarkan status koneksi semua OLT yang aktif. */
export async function refreshOltConnectionStatus(): Promise<ReturnType<typeof getOltConnectionStats>> {
  const configured = OLT_SOURCE_IDS.filter((id) => {
    const config = SOURCE_CONFIG[id];
    return Boolean(config.username && config.password);
  });

  if (!configured.length) {
    connectionsBySource.clear();
    lastConnectionSyncAt = null;
    return getOltConnectionStats();
  }

  for (const id of configured) {
    try {
      await getOltSummary(id, true);
    } catch {
      // Error sudah dicatat getOltSummary; OLT lain tetap diproses.
    }
  }
  return getOltConnectionStats();
}

export async function updateOltLink(
  source: unknown,
  onuId: string,
  customerId: number | null,
  actor: string,
): Promise<void> {
  const id = resolveOltSource(source);
  const summary = await getOltSummary(id);
  const onu = summary.onus.find((item) => item.id === onuId);
  if (!onu) throw httpError.notFound('ONU tidak ditemukan di OLT');

  const key = linkKey(id, onuId);
  const legacyKey = `${LINK_PREFIX}${onuId}`;
  if (id === 'utama') await prisma.setting.deleteMany({ where: { key: legacyKey } });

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
  caches.delete(id);
  connectionsBySource.delete(id);
  await getOltSummary(id, true).catch(() => {});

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
    detail: `${summary.sourceName} · ${onuId} → ${detail}`,
    customerId: customerId && customerId > 0 ? customerId : undefined,
  });
}
