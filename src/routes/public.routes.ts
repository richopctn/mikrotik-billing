import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { proofUrl, uploadProof } from '../middleware/upload';
import { createPublicPayment } from '../services/payment.service';

const router = Router();

const schema = z.object({
  code: z.string().min(1),
  amount: z.coerce.number().int().positive(),
  method: z.string().optional(),
  bankName: z.string().nullable().optional(),
  referenceNo: z.string().nullable().optional(),
  paidAt: z.preprocess(
    (value) => (value === '' || value === null || value === undefined ? undefined : value),
    z.coerce.date().optional(),
  ),
  note: z.string().nullable().optional(),
});

router.post(
  '/payments',
  uploadProof.single('proof'),
  validateBody(schema),
  asyncHandler(async (req, res) => {
    const payment = await createPublicPayment({
      ...req.body,
      proofPath: proofUrl(req.file),
    });
    res.status(201).json({
      success: true,
      message: 'Bukti pembayaran diterima. Menunggu verifikasi admin.',
      data: { id: payment.id, status: payment.status },
    });
  }),
);

export default router;
