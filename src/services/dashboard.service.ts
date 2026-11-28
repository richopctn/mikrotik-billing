import { addDays } from '../lib/billing';
import { prisma } from '../lib/prisma';

export async function getDashboard() {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [
    totalCustomers,
    activeCustomers,
    expiredCustomers,
    pendingPayments,
    revenue,
    expiringSoon,
    recentPayments,
    routers,
  ] = await Promise.all([
    prisma.customer.count(),
    prisma.customer.count({ where: { status: 'ACTIVE' } }),
    prisma.customer.count({ where: { status: 'EXPIRED' } }),
    prisma.payment.count({ where: { status: 'PENDING' } }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: { status: 'APPROVED', reviewedAt: { gte: startOfMonth } },
    }),
    prisma.customer.findMany({
      where: {
        status: 'ACTIVE',
        activeUntil: { gte: now, lte: addDays(now, 7) },
      },
      include: { plan: { select: { name: true } } },
      orderBy: { activeUntil: 'asc' },
      take: 10,
    }),
    prisma.payment.findMany({
      include: { customer: { select: { code: true, name: true } } },
      orderBy: { id: 'desc' },
      take: 10,
    }),
    prisma.routerDevice.findMany({
      select: { id: true, name: true, status: true, lastCheckedAt: true, lastError: true },
    }),
  ]);

  return {
    summary: {
      totalCustomers,
      activeCustomers,
      expiredCustomers,
      pendingPayments,
      revenueThisMonth: revenue._sum.amount ?? 0,
    },
    expiringSoon,
    recentPayments,
    routers,
  };
}
