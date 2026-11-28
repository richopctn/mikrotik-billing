import { httpError } from '../lib/http-error';
import { prisma } from '../lib/prisma';

export interface PlanInput {
  name: string;
  price: number;
  durationDays: number;
  maxLimit?: string;
  burstLimit?: string | null;
  burstThreshold?: string | null;
  burstTime?: string | null;
  description?: string | null;
  isActive?: boolean;
  routerId?: number | null;
}

export async function listPlans() {
  return prisma.plan.findMany({
    include: { router: { select: { id: true, name: true } }, _count: { select: { customers: true } } },
    orderBy: { id: 'desc' },
  });
}

export async function getPlan(id: number) {
  const plan = await prisma.plan.findUnique({ where: { id } });
  if (!plan) throw httpError.notFound('Paket tidak ditemukan');
  return plan;
}

export async function createPlan(input: PlanInput) {
  return prisma.plan.create({
    data: {
      name: input.name,
      price: input.price,
      durationDays: input.durationDays,
      maxLimit: input.maxLimit || '1M/2M',
      burstLimit: input.burstLimit ?? null,
      burstThreshold: input.burstThreshold ?? null,
      burstTime: input.burstTime ?? null,
      description: input.description ?? null,
      isActive: input.isActive ?? true,
      routerId: input.routerId ?? null,
    },
  });
}

export async function updatePlan(id: number, input: Partial<PlanInput>) {
  await getPlan(id);
  return prisma.plan.update({ where: { id }, data: input });
}

export async function deletePlan(id: number) {
  const used = await prisma.customer.count({ where: { planId: id } });
  if (used > 0) throw httpError.conflict(`Paket masih dipakai ${used} pelanggan`);
  await prisma.plan.delete({ where: { id } });
}
