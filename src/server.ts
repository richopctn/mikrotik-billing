import app from './app';
import { env } from './config/env';
import { startExpiryJob } from './jobs/expiry.job';
import { logger } from './lib/logger';
import { startIsolirRedirectServer } from './mikrotik/isolir-redirect.server';

startExpiryJob();
startIsolirRedirectServer();

app.listen(env.PORT, () => {
  logger.info(`Billing API berjalan di http://localhost:${env.PORT}`);
});
