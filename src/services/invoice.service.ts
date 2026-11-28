import { prisma } from '../lib/prisma';

export type InvoiceStatus = 'LUNAS' | 'JATUH_TEMPO' | 'BELUM_BAYAR' | 'TANPA_PAKET';

export interface InvoiceRow {
  id: number;
  code: string;
  customerName: string;
  phone: string | null;
  ipAddress: string;
  planName: string | null;
  amount: number;
  dueDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  status: InvoiceStatus;
  paidAt: string | null;
  paymentId: number | null;
}

function dayStart(date = new Date()): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export async function listInvoices(): Promise<InvoiceRow[]> {
  const customers = await prisma.customer.findMany({
    include: {
      plan: true,
      payments: {
        where: { status: 'APPROVED' },
        orderBy: { paidAt: 'desc' },
        take: 1,
      },
    },
    orderBy: [{ activeUntil: 'asc' }, { code: 'asc' }],
  });

  const today = dayStart();

  return customers.map((customer) => {
    const payment = customer.payments[0] ?? null;
    const amount = customer.plan?.price ?? 0;
    const dueDate = customer.activeUntil?.toISOString() ?? null;
    const periodStart = payment?.periodStart?.toISOString() ?? null;
    const periodEnd = payment?.periodEnd?.toISOString() ?? null;

    let status: InvoiceStatus = 'BELUM_BAYAR';
    if (!customer.plan || amount <= 0) status = 'TANPA_PAKET';
    else if (customer.activeUntil && dayStart(customer.activeUntil) >= today) status = 'LUNAS';
    else if (payment?.periodEnd && dayStart(payment.periodEnd) >= today) status = 'LUNAS';
    else if (customer.activeUntil) status = 'JATUH_TEMPO';

    return {
      id: customer.id,
      code: customer.code,
      customerName: customer.name,
      phone: customer.phone,
      ipAddress: customer.ipAddress,
      planName: customer.plan?.name ?? null,
      amount,
      dueDate,
      periodStart,
      periodEnd,
      status,
      paidAt: payment?.paidAt?.toISOString() ?? null,
      paymentId: payment?.id ?? null,
    };
  });
}

export function invoiceNumber(row: InvoiceRow, prefix = 'INV'): string {
  const year = new Date(row.dueDate ?? Date.now()).getFullYear();
  return `${prefix}-${year}-${String(row.id).padStart(5, '0')}`;
}
