import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { positiveId } from '../lib/params';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import { proofUrl, uploadProof, validateProofFile } from '../middleware/upload';
import {
  approvePayment,
  createManualPayment,
  createPayment,
  listPayments,
  rejectPayment,
  type PaymentActor,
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

function validateBodyOrCleanup(req: Request, res: Response, next: NextFunction) {
  validateBody(createSchema)(req, res, (error) => {
    if (error) {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      return next(error);
    }
    next();
  });
}

function checkProof(req: Request, _res: Response, next: NextFunction) {
  try {
    validateProofFile(req.file);
    next();
  } catch (error) {
    next(error);
  }
}

function actor(req: Request): PaymentActor {
  return { username: req.admin?.username ?? 'admin', id: req.admin?.id };
}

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
  checkProof,
  validateBodyOrCleanup,
  asyncHandler(async (req, res) => {
    const payment = await createPayment({
      ...req.body,
      proofPath: proofUrl(req.file),
    }, actor(req));
    res.status(201).json({ success: true, data: payment });
  }),
);

router.post(
  '/manual',
  validateBody(createSchema),
  asyncHandler(async (req, res) => {
    const payment = await createManualPayment(req.body, actor(req));
    res.status(201).json({ success: true, data: payment });
  }),
);

router.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await approvePayment(positiveId(req.params.id), actor(req)),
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
        positiveId(req.params.id),
        actor(req),
        req.body.reason,
      ),
    });
  }),
);

export default router;
