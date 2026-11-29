import { Router } from 'express';
import multer from 'multer';
import { asyncHandler } from '../lib/async-handler';
import { httpError } from '../lib/http-error';
import { requireAdminRole, requireAuth } from '../middleware/auth';
import {
  backupAll,
  backupDatabase,
  backupRouterConfig,
  deleteBackup,
  listBackups,
  resolveBackupFile,
} from '../services/backup.service';
import { restoreDatabase } from '../services/restore.service';
import { positiveId } from '../lib/params';

const router = Router();
// Semua operasi backup/restore bersifat sensitif, bukan hanya restore & hapus.
router.use(requireAuth, requireAdminRole);

const restoreUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = /\.(db|db3|sqlite|sqlite3)$/i.test(file.originalname);
    if (!allowed) return callback(httpError.badRequest('Pilih file backup .db / .sqlite'));
    callback(null, true);
  },
});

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
    res.json({ success: true, data: await backupRouterConfig(positiveId(req.params.id)) });
  }),
);

router.post(
  '/restore',
  requireAdminRole,
  restoreUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw httpError.badRequest('File backup belum dipilih');
    const includeAdmins = req.body?.includeAdmins === 'true' || req.body?.includeAdmins === true;
    const data = await restoreDatabase(
      req.file.buffer,
      req.admin?.username ?? 'admin',
      includeAdmins,
      req.file.originalname,
    );
    res.json({ success: true, data });
  }),
);

router.get(
  '/:name/download',
  asyncHandler(async (req, res) => {
    const file = resolveBackupFile(req.params.name);
    res.download(file, req.params.name);
  }),
);

router.delete(
  '/:name',
  requireAdminRole,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await deleteBackup(req.params.name) });
  }),
);

export default router;
