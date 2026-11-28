/** Jalankan backup sekali: npx tsx scripts/backup-now.ts */
import { backupAll } from '../src/services/backup.service';

backupAll()
  .then((result) => {
    console.log(`Database: ${result.file}`);
    for (const router of result.routers ?? []) {
      console.log(`${router.name}: ${router.file}`);
    }
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
