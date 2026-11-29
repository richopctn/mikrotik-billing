import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import {
  checkRouter,
  createRouter,
  deleteRouter,
  getRouter,
  listRouters,
  sanitizeRouter,
  updateRouter,
} from '../services/router.service';
import { diagnoseRouter } from '../services/diagnose.service';
import {
  importRouterCustomers,
  previewRouterImport,
} from '../services/router-import.service';
import { positiveId } from '../lib/params';

const router = Router();
router.use(requireAuth);

const schema = z.object({
  name: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).optional(),
  user: z.string().min(1),
  password: z.string().min(1).optional(),
  useTls: z.boolean().optional(),
  rejectUnauthorized: z.boolean().optional(),
  activeList: z.string().min(1).optional(),
  expiredList: z.string().min(1).optional(),
  queuePrefix: z.string().optional(),
});

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: (await listRouters()).map(sanitizeRouter) });
  }),
);

router.post(
  '/',
  validateBody(schema),
  asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: sanitizeRouter(await createRouter(req.body)) });
  }),
);

router.get(
  '/:id/diagnose',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await diagnoseRouter(positiveId(req.params.id)) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: sanitizeRouter(await getRouter(positiveId(req.params.id))) });
  }),
);

router.put(
  '/:id',
  validateBody(schema.partial()),
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: sanitizeRouter(await updateRouter(positiveId(req.params.id), req.body)),
    });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await deleteRouter(positiveId(req.params.id));
    res.json({ success: true, message: 'Router dihapus' });
  }),
);

router.post(
  '/:id/test',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await checkRouter(positiveId(req.params.id)) });
  }),
);

router.get(
  '/:id/import/preview',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await previewRouterImport(positiveId(req.params.id)) });
  }),
);

router.post(
  '/:id/import',
  validateBody(
    z.object({
      queueIds: z.array(z.string().min(1)).min(1),
    }),
  ),
  asyncHandler(async (req, res) => {
    const result = await importRouterCustomers(
      positiveId(req.params.id),
      req.body.queueIds,
      req.admin?.username ?? 'admin',
    );
    res.json({ success: true, data: result });
  }),
);

export default router;
