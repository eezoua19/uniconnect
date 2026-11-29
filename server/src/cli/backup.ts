// Sauvegarde cohérente de la base : npm run backup -w server
import { openDb, migrate } from '../db.ts';
import { createBackup } from '../lib/backup.ts';

openDb();
migrate();
try {
  const b = createBackup();
  console.log(`✅ Sauvegarde : ${b.file}\n   Taille : ${(b.size / 1024).toFixed(0)} Ko · SHA-256 : ${b.sha256}`);
  process.exit(0);
} catch (e: any) {
  console.error('❌ Échec de la sauvegarde :', e?.message);
  process.exit(1);
}
