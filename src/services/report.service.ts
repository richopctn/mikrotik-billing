import { prisma } from '../lib/prisma';

export interface ReportRange {
  from: Date;
  to: Date;
}

export interface ReportSummary {
  range: { from: string; to: string };
  totalApproved: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  byDay: Array<{ date: string; total: number; count: number }>;
  byCustomer: Array<{ code: string; name: string; total: number; count: number }>;
  byBank: Array<{ bank: string; total: number; count: number }>;
  rows: Array<{
    id: number;
    date: string;
    code: string;
    customer: string;
    amount: number;
    status: string;
    bank: string | null;
    reference: string | null;
  }>;
}

function parseDate(value: unknown, fallback: Date): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? fallback : date;
}

function dayKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function resolveRange(from?: unknown, to?: unknown): ReportRange {
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999));
  const parsedFrom = parseDate(from, first);
  const parsedTo = parseDate(to, last);
  parsedTo.setUTCHours(23, 59, 59, 999);
  return { from: parsedFrom, to: parsedTo };
}

export async function getReportSummary(range: ReportRange): Promise<ReportSummary> {
  const payments = await prisma.payment.findMany({
    where: {
      OR: [
        { paidAt: { gte: range.from, lte: range.to } },
        { paidAt: null, createdAt: { gte: range.from, lte: range.to } },
      ],
    },
    include: { customer: { select: { code: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  });

  const byDay = new Map<string, { total: number; count: number }>();
  const byCustomer = new Map<string, { code: string; name: string; total: number; count: number }>();
  const byBank = new Map<string, { total: number; count: number }>();
  const rows: ReportSummary['rows'] = [];
  let totalApproved = 0;
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;

  for (const payment of payments) {
    const date = payment.paidAt ?? payment.createdAt;
    const key = dayKey(date);
    const approved = payment.status === 'APPROVED';

    if (approved) {
      totalApproved += payment.amount;
      approvedCount += 1;
      const day = byDay.get(key) ?? { total: 0, count: 0 };
      day.total += payment.amount;
      day.count += 1;
      byDay.set(key, day);

      const customerKey = String(payment.customerId);
      const customer = byCustomer.get(customerKey) ?? {
        code: payment.customer.code,
        name: payment.customer.name,
        total: 0,
        count: 0,
      };
      customer.total += payment.amount;
      customer.count += 1;
      byCustomer.set(customerKey, customer);

      const bank = payment.bankName || 'Manual';
      const bankRow = byBank.get(bank) ?? { total: 0, count: 0 };
      bankRow.total += payment.amount;
      bankRow.count += 1;
      byBank.set(bank, bankRow);
    } else if (payment.status === 'PENDING') pendingCount += 1;
    else if (payment.status === 'REJECTED') rejectedCount += 1;

    rows.push({
      id: payment.id,
      date: date.toISOString(),
      code: payment.customer.code,
      customer: payment.customer.name,
      amount: payment.amount,
      status: payment.status,
      bank: payment.bankName,
      reference: payment.referenceNo,
    });
  }

  return {
    range: { from: dayKey(range.from), to: dayKey(range.to) },
    totalApproved,
    approvedCount,
    pendingCount,
    rejectedCount,
    byDay: [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date, ...value })),
    byCustomer: [...byCustomer.values()].sort((a, b) => b.total - a.total),
    byBank: [...byBank.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .map(([bank, value]) => ({ bank, ...value })),
    rows: rows.reverse(),
  };
}

function csvCell(value: unknown): string {
  let text = String(value ?? '');
  // Excel menjalankan sel yang diawali karakter ini sebagai rumus.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function reportToCsv(summary: ReportSummary): string {
  const header = ['Tanggal', 'ID', 'Kode', 'Pelanggan', 'Jumlah', 'Status', 'Bank', 'Referensi'];
  const lines = [
    header.map(csvCell).join(','),
    ...summary.rows.map((row) =>
      [
        row.date.slice(0, 10),
        row.id,
        row.code,
        row.customer,
        row.amount,
        row.status,
        row.bank,
        row.reference,
      ]
        .map(csvCell)
        .join(','),
    ),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
