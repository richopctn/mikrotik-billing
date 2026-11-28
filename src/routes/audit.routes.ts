import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { asyncHandler } from '../lib/async-handler';
import { requireAuth } from '../middleware/auth';
import { prisma } from '../lib/prisma';

const router = Router();
router.use(requireAuth);

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Number(req.query.limit);
    const where: Prisma.AuditLogWhereInput = {};
    const actor = text(req.query.actor);
    const action = text(req.query.action);
    if (actor) where.actor = { contains: actor };
    if (action) where.action = { contains: action };

    const dateFilter: Prisma.DateTimeFilter = {};
    const from = text(req.query.from);
    const to = text(req.query.to);
    if (from && !Number.isNaN(Date.parse(from))) dateFilter.gte = new Date(from);
    if (to && !Number.isNaN(Date.parse(to))) {
      const end = new Date(to);
      if (end.toISOString().slice(11, 19) === '00:00:00') end.setHours(23, 59, 59, 999);
      dateFilter.lte = end;
    }
    if (Object.keys(dateFilter).length) where.createdAt = dateFilter;

    res.json({
      success: true,
      data: await prisma.auditLog.findMany({
        where,
        include: { customer: { select: { code: true, name: true } } },
        orderBy: { id: 'desc' },
        take: Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 200) : 50,
      }),
    });
  }),
);

export default router;
