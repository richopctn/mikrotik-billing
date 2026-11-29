import app from './app';
import { env } from './config/env';
import { startBackupJob } from './services/backup.service';
import { startExpiryJob } from './jobs/expiry.job';
import { startOltSyncJob } from './jobs/olt-sync.job';
import { startTrafficHistoryJob } from './services/traffic-history.service';
import { logger } from './lib/logger';
import { startIsolirRedirectServer } from './mikrotik/isolir-redirect.server';

startExpiryJob();
startOltSyncJob();
startIsolirRedirectServer();
startBackupJob();
startTrafficHistoryJob();

app.listen(env.PORT, () => {
  logger.info(`Billing API berjalan di http://localhost:${env.PORT}`);
});
