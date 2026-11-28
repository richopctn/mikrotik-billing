import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import { proofUrl, uploadProof } from '../middleware/upload';
import {
  approvePayment,
  createManualPayment,
  createPayment,
  listPayments,
  rejectPayment,
} from '../services/payment.service';

const router = Router();
router.use(requireAuth);

const optionalDate = z.preprocess(
  (value) => (value === '' || value === null || value === undefined ? undefined : value),
  z.coerce.date().optional(),
);

const createSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  amount: z.coerce.number().int().positive(),
  method: z.string().optional(),
  bankName: z.string().nullable().optional(),
  referenceNo: z.string().nullable().optional(),
  paidAt: optionalDate,
  note: z.string().nullable().optional(),
});

const rejectSchema = z.object({
  reason: z.string().optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const customerId = Number(req.query.customerId);
    const page = Number(req.query.page);
    const limit = Number(req.query.limit);

    res.json({
      success: true,
      data: await listPayments({
        status,
        customerId: Number.isFinite(customerId) && customerId > 0 ? customerId : undefined,
        page: Number.isFinite(page) && page > 0 ? Math.floor(page) : 1,
        limit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 20,
      }),
    });
  }),
);

router.post(
  '/',
  uploadProof.single('proof'),
  validateBody(createSchema),
  asyncHandler(async (req, res) => {
    const payment = await createPayment({
      ...req.body,
      proofPath: proofUrl(req.file),
    }, req.admin?.username ?? 'admin');
    res.status(201).json({ success: true, data: payment });
  }),
);

router.post(
  '/manual',
  validateBody(createSchema),
  asyncHandler(async (req, res) => {
    const payment = await createManualPayment(req.body, req.admin?.username ?? 'admin');
    res.status(201).json({ success: true, data: payment });
  }),
);

router.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await approvePayment(Number(req.params.id), req.admin?.username ?? 'admin'),
    });
  }),
);

router.post(
  '/:id/reject',
  validateBody(rejectSchema),
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await rejectPayment(
        Number(req.params.id),
        req.admin?.username ?? 'admin',
        req.body.reason,
      ),
    });
  }),
);

export default router;
