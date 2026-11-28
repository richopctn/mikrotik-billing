import { Router } from 'express';
import { asyncHandler } from '../lib/async-handler';
import { requireAuth } from '../middleware/auth';
import { prisma } from '../lib/prisma';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Number(req.query.limit);
    res.json({
      success: true,
      data: await prisma.auditLog.findMany({
        include: { customer: { select: { code: true, name: true } } },
        orderBy: { id: 'desc' },
        take: Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 200) : 50,
      }),
    });
  }),
);

export default router;
