import { Router } from 'express';
import { asyncHandler } from '../lib/async-handler';
import { requireAuth } from '../middleware/auth';
import { getReportSummary, reportToCsv, resolveRange } from '../services/report.service';

const router = Router();
router.use(requireAuth);

function rangeFromQuery(query: Record<string, unknown>) {
  return resolveRange(query.from, query.to);
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getReportSummary(rangeFromQuery(req.query)) });
  }),
);

router.get(
  '/export.csv',
  asyncHandler(async (req, res) => {
    const summary = await getReportSummary(rangeFromQuery(req.query));
    res
      .status(200)
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="laporan-${summary.range.from}-${summary.range.to}.csv"`,
      })
      .send(reportToCsv(summary));
  }),
);

export default router;
