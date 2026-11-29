import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import {
  createPlan,
  deletePlan,
  getPlan,
  listPlans,
  updatePlan,
} from '../services/plan.service';
import { positiveId } from '../lib/params';

const router = Router();
router.use(requireAuth);

const schema = z.object({
  name: z.string().min(1),
  price: z.number().int().nonnegative(),
  durationDays: z.number().int().positive(),
  maxLimit: z.string().min(1).optional(),
  burstLimit: z.string().nullable().optional(),
  burstThreshold: z.string().nullable().optional(),
  burstTime: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  routerId: z.number().int().positive().nullable().optional(),
});

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await listPlans() });
  }),
);

router.post(
  '/',
  validateBody(schema),
  asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await createPlan(req.body) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getPlan(positiveId(req.params.id)) });
  }),
);

router.put(
  '/:id',
  validateBody(schema.partial()),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await updatePlan(positiveId(req.params.id), req.body) });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await deletePlan(positiveId(req.params.id));
    res.json({ success: true, message: 'Paket dihapus' });
  }),
);

export default router;
