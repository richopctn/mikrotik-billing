import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/async-handler';
import { validateBody } from '../lib/validate';
import { requireAuth } from '../middleware/auth';
import { getRuntimeStatus, getSettings, SETTING_KEYS, updateSettings } from '../services/settings.service';

const router = Router();
router.use(requireAuth);

const shape = Object.fromEntries(SETTING_KEYS.map((key) => [key, z.string().max(2000).optional()]));
const updateSchema = z.object(shape).strict();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await getSettings() });
  }),
);

router.get(
  '/status',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: getRuntimeStatus() });
  }),
);

router.put(
  '/',
  validateBody(updateSchema),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await updateSettings(req.body) });
  }),
);

export default router;
