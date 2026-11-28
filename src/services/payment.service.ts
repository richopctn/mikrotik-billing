import { Prisma } from '@prisma/client';
import { computePeriod } from '../lib/billing';
import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';
import { logAudit } from './audit.service';
import { provisionCustomer } from './customer.service';

export interface CreatePaymentInput {
  customerId: number;
  amount: number;
  method?: string;
  bankName?: string | null;
  referenceNo?: string | null;
  paidAt?: Date | null;
  note?: string | null;
  proofPath?: string | null;
}

export interface ListPaymentParams {
  status?: string;
  customerId?: number;
  page?: number;
  limit?: number;
}

export async function listPayments(params: ListPaymentParams = {}) {
  const page = Math.max(params.page ?? 1, 1);
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
  const where: Prisma.PaymentWhereInput = {};

  if (params.status) where.status = params.status;
  if (params.customerId) where.customerId = params.customerId;

  const [data, total] = await prisma.$transaction([
    prisma.payment.findMany({
      where,
      include: {
        customer: { select: { id: true, code: true, name: true, ipAddress: true } },
      },
      orderBy: { id: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.payment.count({ where }),
  ]);

  return { data, total, page, limit };
}

export async function getPayment(id: number) {
  const payment = await prisma.payment.findUnique({
    where: { id },
    include: { customer: true },
  });
  if (!payment) throw httpError.notFound('Pembayaran tidak ditemukan');
  return payment;
}

export async function createPayment(input: CreatePaymentInput, actor = 'admin') {
  const customer = await prisma.customer.findUnique({ where: { id: input.customerId } });
  if (!customer) throw httpError.badRequest('Pelanggan tidak ditemukan');

  const payment = await prisma.payment.create({
    data: {
      customerId: input.customerId,
      amount: input.amount,
      method: input.method || 'MANUAL',
      bankName: input.bankName ?? null,
      referenceNo: input.referenceNo ?? null,
      paidAt: input.paidAt ?? null,
      note: input.note ?? null,
      proofPath: input.proofPath ?? null,
      status: 'PENDING',
    },
  });

  await logAudit({
    action: 'CREATE_PAYMENT',
    entity: 'Payment',
    entityId: payment.id,
    customerId: customer.id,
    actor,
    detail: `Pembayaran ${customer.code} sebesar ${input.amount}`,
  });

  return payment;
}

/** Dipakai admin: pembayaran manual langsung disetujui dan masa aktif diperpanjang. */
export async function createManualPayment(input: CreatePaymentInput, actor = 'admin') {
  const customer = await prisma.customer.findUnique({
    where: { id: input.customerId },
    include: { plan: true },
  });
  if (!customer) throw httpError.badRequest('Pelanggan tidak ditemukan');
  if (!customer.plan) throw httpError.badRequest('Paket pelanggan belum diatur');

  const payment = await createPayment(input, actor);
  return approvePayment(payment.id, actor);
}

/** Dipakai endpoint publik: pelanggan mengirim bukti bayar dengan kode pelanggan. */
export async function createPublicPayment(
  input: Omit<CreatePaymentInput, 'customerId'> & { code: string },
) {
  const customer = await prisma.customer.findUnique({ where: { code: input.code } });
  if (!customer) throw httpError.badRequest('Kode pelanggan tidak ditemukan');

  return createPayment(
    {
      customerId: customer.id,
      amount: input.amount,
      method: input.method,
      bankName: input.bankName,
      referenceNo: input.referenceNo,
      paidAt: input.paidAt,
      note: input.note,
      proofPath: input.proofPath,
    },
    'public',
  );
}

export async function approvePayment(id: number, reviewer: string) {
  const reviewedBy = Number.isFinite(Number(reviewer)) ? Number(reviewer) : null;
  let customerId = 0;
  let period: { start: Date; end: Date } | undefined;

  // Klaim status PENDING di dalam transaksi yang sama dengan perpanjangan masa
  // aktif. Dua admin menekan Approve bersamaan tidak boleh memperpanjang dobel.
  const approved = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id } });
    if (!payment) throw httpError.notFound('Pembayaran tidak ditemukan');
    if (payment.status !== 'PENDING') {
      throw httpError.conflict(`Pembayaran sudah ${payment.status}`);
    }

    const customer = await tx.customer.findUnique({
      where: { id: payment.customerId },
      include: { plan: true },
    });
    if (!customer?.plan) throw httpError.badRequest('Paket pelanggan tidak ditemukan');

    const nextPeriod = computePeriod(
      customer.activeUntil,
      new Date(),
      customer.plan.durationDays,
    );
    const claim = await tx.payment.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        periodStart: nextPeriod.start,
        periodEnd: nextPeriod.end,
        reviewedBy,
        reviewedAt: new Date(),
      },
    });
    if (claim.count !== 1) throw httpError.conflict('Pembayaran sudah diproses admin lain');

    await tx.customer.update({
      where: { id: customer.id },
      data: { status: 'ACTIVE', activeUntil: nextPeriod.end },
    });

    customerId = customer.id;
    period = nextPeriod;
    return { ...payment, status: 'APPROVED' as const };
  });

  let syncError: string | null = null;
  try {
    await provisionCustomer(customerId, 'activate', reviewer);
  } catch (error) {
    syncError = error instanceof Error ? error.message : String(error);
  }

  await logAudit({
    action: 'APPROVE_PAYMENT',
    entity: 'Payment',
    entityId: id,
    customerId,
    actor: reviewer,
    detail: `Periode ${period!.start.toISOString()} s.d. ${period!.end.toISOString()}`,
  });

  return { ...approved, syncError };
}

export async function rejectPayment(id: number, reviewer: string, reason?: string) {
  const payment = await getPayment(id);
  if (payment.status !== 'PENDING') {
    throw httpError.conflict(`Pembayaran sudah ${payment.status}`);
  }

  const claim = await prisma.payment.updateMany({
    where: { id, status: 'PENDING' },
    data: {
      status: 'REJECTED',
      reviewedBy: Number.isFinite(Number(reviewer)) ? Number(reviewer) : null,
      reviewedAt: new Date(),
      rejectionReason: reason ?? null,
    },
  });
  if (claim.count !== 1) throw httpError.conflict('Pembayaran sudah diproses admin lain');
  const updated = await prisma.payment.findUniqueOrThrow({ where: { id } });

  await logAudit({
    action: 'REJECT_PAYMENT',
    entity: 'Payment',
    entityId: id,
    customerId: payment.customerId,
    actor: reviewer,
    detail: reason ?? 'Tanpa alasan',
  });

  return updated;
}
