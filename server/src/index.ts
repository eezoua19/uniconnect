import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { openDb, migrate, get } from './db.ts';
import { initRealtime } from './realtime.ts';
import { startScheduler, tick } from './scheduler.ts';
import { assertSecretsConfigured, assertSafeEnvironment } from './lib/security.ts';

assertSecretsConfigured();
assertSafeEnvironment();
openDb();
const applied = migrate();
if (applied.length) console.log(`[db] migrations appliquées : ${applied.join(', ')}`);

if (!get("SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'")) {
  console.warn('[⚠] Aucun Super Administrateur. Exécutez : npm run bootstrap:superadmin -w server');
}

const app = createApp();
const server = createServer(app);
initRealtime(server);
tick();
startScheduler();

server.listen(config.port, () => {
  console.log(`\n  UniConnect — API et temps réel`);
  console.log(`  ▸ http://localhost:${config.port}  (${config.env})`);
  console.log(`  ▸ Assistant IA : ${config.ai.provider === 'none' ? 'recherche documentaire (aucune clé configurée)' : config.ai.provider}`);
  console.log(`  ▸ E-mails : ${config.smtp.url ? 'SMTP configuré' : 'file locale (mode dev)'}\n`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { console.log('\nArrêt…'); server.close(() => process.exit(0)); });
}
