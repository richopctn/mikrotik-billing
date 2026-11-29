import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAdminRole, requireAuth } from '../middleware/auth';
import { createAdmin, deleteAdmin, listAdmins, updateAdmin } from '../services/admin.service';
import { logAudit } from '../services/audit.service';
import { positiveId } from '../lib/params';

const router = Router();
router.use(requireAuth, requireAdminRole);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await listAdmins() });
  }),
);

router.post(
  '/',
  validateBody(
    z.object({
      username: z.string().min(3).max(40),
      name: z.string().min(1).max(80),
      password: z.string().min(8).max(200),
      role: z.string().max(30).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const admin = await createAdmin(req.body);
    await logAudit({
      action: 'CREATE_ADMIN',
      entity: 'Admin',
      entityId: admin.id,
      actor: req.admin!.username,
      detail: admin.username,
    });
    res.status(201).json({ success: true, data: admin });
  }),
);

router.put(
  '/:id',
  validateBody(
    z
      .object({
        name: z.string().min(1).max(80).optional(),
        role: z.string().max(30).optional(),
        password: z.string().min(8).max(200).optional(),
      })
      .strict(),
  ),
  asyncHandler(async (req, res) => {
    const id = positiveId(req.params.id);
    const admin = await updateAdmin(id, req.body);
    await logAudit({
      action: 'UPDATE_ADMIN',
      entity: 'Admin',
      entityId: id,
      actor: req.admin!.username,
      detail: admin.username,
    });
    res.json({ success: true, data: admin });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = positiveId(req.params.id);
    const removed = await deleteAdmin(id, req.admin!.id);
    await logAudit({
      action: 'DELETE_ADMIN',
      entity: 'Admin',
      entityId: id,
      actor: req.admin!.username,
      detail: removed.username,
    });
    res.json({ success: true, data: removed });
  }),
);

export default router;
