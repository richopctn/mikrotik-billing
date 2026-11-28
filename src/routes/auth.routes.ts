import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import { changePassword, login } from '../services/auth.service';
import { logAudit } from '../services/audit.service';

const router = Router();

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

router.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await login(req.body) });
  }),
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: { admin: req.admin } });
  }),
);

const passwordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

router.post(
  '/password',
  requireAuth,
  validateBody(passwordSchema),
  asyncHandler(async (req, res) => {
    await changePassword(req.admin!.id, req.body.currentPassword, req.body.newPassword);
    await logAudit({
      action: 'CHANGE_PASSWORD',
      entity: 'Admin',
      entityId: req.admin!.id,
      actor: req.admin!.username,
    });
    res.json({ success: true, data: { changed: true } });
  }),
);

export default router;
