import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { proofUrl, uploadProof, validateProofFile } from '../middleware/upload';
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

const validateBodyOrCleanup = (req: Request, res: Response, next: NextFunction) => {
  validateBody(schema)(req, res, (error) => {
    if (error) {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      return next(error);
    }
    next();
  });
};

router.post(
  '/payments',
  uploadProof.single('proof'),
  (req, _res, next) => {
    try {
      validateProofFile(req.file);
      next();
    } catch (error) {
      next(error);
    }
  },
  validateBodyOrCleanup,
  asyncHandler(async (req, res) => {
    let payment;
    try {
      payment = await createPublicPayment({
        ...req.body,
        proofPath: proofUrl(req.file),
      });
    } catch (error) {
      // Jangan tinggalkan file bukti yatim jika pembayaran ditolak/dedupe.
      if (req.file) fs.rmSync(req.file.path, { force: true });
      throw error;
    }
    res.status(201).json({
      success: true,
      message: 'Bukti pembayaran diterima. Menunggu verifikasi admin.',
      data: { id: payment.id, status: payment.status },
    });
  }),
);

export default router;
