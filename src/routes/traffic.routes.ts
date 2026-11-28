import { Router } from 'express';
import { asyncHandler } from '../lib/async-handler';
import { requireAuth } from '../middleware/auth';
import { getTrafficHistory } from '../services/traffic-history.service';
import { getLiveTraffic } from '../services/traffic.service';

const router = Router();
router.use(requireAuth);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const minutes = Number(req.query.minutes);
    res.json({
      success: true,
      data: await getTrafficHistory(Number.isFinite(minutes) ? minutes : 60),
    });
  }),
);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await getLiveTraffic() });
  }),
);

export default router;
