import net from 'node:net';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import { bulkCustomerAction } from '../services/bulk.service';
import {
  activateCustomer,
  createCustomer,
  getCustomer,
  getCustomerStats,
  listCustomers,
  removeCustomer,
  suspendCustomer,
  syncCustomerStatus,
  updateCustomer,
  updateCustomerPhone,
} from '../services/customer.service';
import { positiveId } from '../lib/params';

const router = Router();
router.use(requireAuth);

const codeSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]{2,50}$/, 'Kode hanya boleh huruf, angka, titik, underscore, dan dash');

const createSchema = z.object({
  code: codeSchema,
  name: z.string().min(1),
  phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  ipAddress: z.string().refine((value) => net.isIP(value) > 0, 'Alamat IP tidak valid'),
  macAddress: z.string().nullable().optional(),
  routerId: z.number().int().positive(),
  planId: z.number().int().positive().nullable().optional(),
  status: z.enum(['PENDING', 'ACTIVE', 'EXPIRED', 'SUSPENDED']).optional(),
  activeUntil: z.coerce.date().nullable().optional(),
  notes: z.string().nullable().optional(),
});

function positiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await listCustomers({
        search: optionalString(req.query.search),
        status: optionalString(req.query.status),
        connection: req.query.connection === 'DOWN' ? 'DOWN' : undefined,
        routerId: req.query.routerId ? positiveInt(req.query.routerId, 0) : undefined,
        planId: req.query.planId ? positiveInt(req.query.planId, 0) : undefined,
        page: positiveInt(req.query.page, 1),
        limit: positiveInt(req.query.limit, 20),
      }),
    });
  }),
);

router.post(
  '/',
  validateBody(createSchema),
  asyncHandler(async (req, res) => {
    const actor = req.admin?.username ?? 'admin';
    res.status(201).json({ success: true, data: await createCustomer(req.body, actor) });
  }),
);

router.post(
  '/bulk',
  validateBody(
    z.object({
      ids: z.array(z.number().int().positive()).min(1).max(500),
      action: z.enum(['activate', 'suspend', 'sync', 'delete']),
    }),
  ),
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await bulkCustomerAction(
        req.body.ids,
        req.body.action,
        req.admin?.username ?? 'admin',
      ),
    });
  }),
);

router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await getCustomerStats() });
  }),
);

router.put(
  '/:id/phone',
  validateBody(z.object({ phone: z.string().max(50).nullable() }).strict()),
  asyncHandler(async (req, res) => {
    const actor = req.admin?.username ?? 'admin';
    res.json({
      success: true,
      data: await updateCustomerPhone(positiveId(req.params.id), req.body.phone, actor),
    });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getCustomer(positiveId(req.params.id)) });
  }),
);

router.put(
  '/:id',
  validateBody(createSchema.partial()),
  asyncHandler(async (req, res) => {
    const actor = req.admin?.username ?? 'admin';
    res.json({
      success: true,
      data: await updateCustomer(positiveId(req.params.id), req.body, actor),
    });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await removeCustomer(positiveId(req.params.id), req.admin?.username ?? 'admin');
    res.json({ success: true, message: 'Pelanggan dihapus' });
  }),
);

router.post(
  '/:id/sync',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await syncCustomerStatus(positiveId(req.params.id), req.admin?.username ?? 'admin'),
    });
  }),
);

router.post(
  '/:id/activate',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await activateCustomer(positiveId(req.params.id), req.admin?.username ?? 'admin'),
    });
  }),
);

router.post(
  '/:id/suspend',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await suspendCustomer(
        positiveId(req.params.id),
        req.admin?.username ?? 'admin',
        'SUSPENDED',
      ),
    });
  }),
);

export default router;
