import { Router } from 'express';
import { asyncHandler } from '../lib/async-handler';
import { requireAuth } from '../middleware/auth';
import { getLiveTraffic } from '../services/traffic.service';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await getLiveTraffic() });
  }),
);

export default router;
