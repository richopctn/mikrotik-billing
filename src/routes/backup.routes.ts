import { Router } from 'express';
import { asyncHandler } from '../lib/async-handler';
import { requireAuth } from '../middleware/auth';
import {
  backupAll,
  backupDatabase,
  backupRouterConfig,
  listBackups,
} from '../services/backup.service';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await listBackups() });
  }),
);

router.post(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await backupAll() });
  }),
);

router.post(
  '/database',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await backupDatabase() });
  }),
);

router.post(
  '/router/:id',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await backupRouterConfig(Number(req.params.id)) });
  }),
);

export default router;
