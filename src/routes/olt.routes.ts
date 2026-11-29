import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { httpError } from '../lib/http-error';
import { validateBody } from '../lib/validate';
import { requireAdminRole, requireAuth } from '../middleware/auth';
import { getOltSummary, resolveOltSource, updateOltLink } from '../services/olt.service';

const router = Router();
router.use(requireAuth, requireAdminRole);

const sourceSchema = z.enum(['utama', 'wora-wari']);
const linkSchema = z.object({
  source: sourceSchema.default('utama'),
  onuId: z.string().min(1).max(80).regex(/^[\w/:.-]+$/),
  customerId: z.number().int().min(0).nullable(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = sourceSchema.safeParse(req.query.olt ?? 'utama');
    if (!parsed.success) throw httpError.badRequest('OLT tidak dikenali');
    const force = String(req.query.force ?? '') === '1';
    res.json({ success: true, data: await getOltSummary(parsed.data, force) });
  }),
);

router.put(
  '/link',
  validateBody(linkSchema),
  asyncHandler(async (req, res) => {
    const { source, onuId, customerId } = req.body as z.infer<typeof linkSchema>;
    await updateOltLink(resolveOltSource(source), onuId, customerId, req.admin?.username || 'system');
    res.json({ success: true, data: { source, onuId, customerId } });
  }),
);

router.use((_req, _res, next) => next(httpError.notFound('Endpoint OLT tidak ditemukan')));

export default router;
