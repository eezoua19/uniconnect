// Restauration d'une sauvegarde — SERVEUR ARRÊTÉ : npm run restore -w server -- <fichier.db> [--skip-checksum]
import { openDb } from '../db.ts';
import { restoreBackup } from '../lib/backup.ts';

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) { console.error('Usage : npm run restore -w server -- <fichier-de-sauvegarde.db> [--skip-checksum]'); process.exit(1); }
try {
  openDb();
  const r = restoreBackup(file, { skipChecksum: process.argv.includes('--skip-checksum') });
  console.log(`✅ Base restaurée depuis ${r.restoredFrom}\n   ${r.tables} tables · contrôle d'intégrité : ${r.integrity}\n   Copie de sécurité de l'ancienne base : ${r.safetyCopy}`);
  process.exit(0);
} catch (e: any) {
  console.error('❌ Restauration refusée :', e?.message);
  process.exit(1);
}
