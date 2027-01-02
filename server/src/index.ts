import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { config } from './config.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDb, migrate, get, getDb, closeDb } from './db.ts';
import { syncNewPermissions } from './cli/seed-helpers.ts';
import { restoreDbFromCloud, startCloudSync, snapshotDb, flushCloud, cloudEnabled } from './lib/cloud.ts';
import { initRealtime, closeRealtime } from './realtime.ts';
import { startScheduler, stopScheduler, tick } from './scheduler.ts';
import { mailProvider } from './lib/mailer.ts';
import { assertSecretsConfigured, assertSafeEnvironment } from './lib/security.ts';
import { createBackup } from './lib/backup.ts';
import { purgeDemoAccounts } from './lib/purgeDemo.ts';

assertSecretsConfigured();
assertSafeEnvironment();

// Hébergement sans disque permanent : on récupère d'abord la dernière copie distante de la base (voir lib/cloud.ts).
// En cas d'échec, le serveur NE démarre PAS : une base vide écraserait ensuite la bonne copie.
const cloud = await restoreDbFromCloud();
if (cloud === 'restored') console.log('[cloud] base restaurée depuis le stockage distant');
let seeded = false;
if (cloud === 'absent') {
  console.log('[cloud] aucune copie distante : premier démarrage');
  if (config.firstBootDemoPassword && config.firstBootDemoPassword.toLowerCase() === 'uniconnect2026!') throw new Error("FIRST_BOOT_DEMO_PASSWORD ne peut pas être le mot de passe de démonstration public (UniConnect2026!) : choisis-en un autre.");
  if (config.firstBootDemoPassword && !fs.existsSync(config.dbPath)) seeded = seedDemo(config.firstBootDemoPassword);
}

/** Premier démarrage d'un hébergement de démonstration : jeu de démonstration + mot de passe propre à cet hébergement. */
function seedDemo(password: string) {
  console.log('[cloud] création de la base de démonstration…');
  const cli = path.join(config.root, 'src', 'cli');
  for (const [script, extra] of [['seed.ts', {}], ['demo-password.ts', { DEMO_PW: password }]] as const) {
    // NODE_ENV=development : le script de démonstration refuse (à juste titre) de tourner avec NODE_ENV=production
    const r = spawnSync(process.execPath, [path.join(cli, script)], { env: { ...process.env, ...extra, NODE_ENV: 'development' }, cwd: config.root, stdio: 'inherit' });
    if (r.status !== 0) {
      // Sinon le redémarrage suivant servirait une base ouverte avec le mot de passe de démonstration public
      for (const s of ['', '-wal', '-shm']) fs.rmSync(config.dbPath + s, { force: true });
      throw new Error(`échec de ${script} au premier démarrage`);
    }
  }
  return true;
}

openDb();
const applied = migrate();
if (applied.length) console.log(`[db] migrations appliquées : ${applied.join(', ')}`);
const newPerms = get('SELECT 1 FROM roles LIMIT 1') ? syncNewPermissions() : [];
if (newPerms.length) console.log(`[droits] nouveaux droits ajoutés : ${newPerms.join(', ')}`);

if (!get("SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'")) {
  console.warn('[⚠] Aucun Super Administrateur. Exécute : npm run bootstrap:superadmin -w server');
}

let purged = false;
if (config.purgeDemoOnBoot) {
  // Suppression demandée par l'administrateur (PURGE_DEMO_ON_BOOT=true) : sauvegarde d'abord, comptes réels jamais touchés.
  const plan = purgeDemoAccounts(false);
  if (!plan.demoAccounts) console.log('[démo] aucun compte de démonstration à supprimer (retire PURGE_DEMO_ON_BOOT)');
  else if (!plan.realAccounts) console.error('[démo] suppression refusée : aucun compte réel ne resterait, plus personne ne pourrait se connecter');
  else {
    try {
      createBackup(null);
      const done = purgeDemoAccounts(true);
      purged = true;
      console.log(`[démo] ${done.demoAccounts} compte(s) de démonstration supprimé(s), ${done.realAccounts} compte(s) réel(s) conservé(s). Retire PURGE_DEMO_ON_BOOT.`);
    } catch (e: any) { console.error('[démo] suppression annulée, rien n’a été modifié :', e?.message); }
  }
}

startCloudSync(getDb);
if (seeded || purged) await snapshotDb(true);
if (cloudEnabled()) console.log(`[cloud] copie de la base toutes les ${config.cloud.syncSeconds} s si elle change, et à l'arrêt`);

const app = createApp();
const server = createServer(app);
initRealtime(server);
tick();
startScheduler();

server.listen(config.port, () => {
  console.log(`\n  UniConnect — API et temps réel`);
  console.log(`  ▸ http://localhost:${config.port}  (${config.env})`);
  console.log(`  ▸ Assistant IA : ${config.ai.provider === 'none' ? 'recherche documentaire (aucune clé configurée)' : config.ai.provider}`);
  console.log(`  ▸ E-mails : ${({ brevo: 'Brevo (API)', smtp: 'SMTP configuré', json: 'transport factice (aucun envoi)', none: 'file locale (mode dev)' } as const)[mailProvider()]}\n`);
});

// Filet de sécurité : une promesse oubliée ne doit pas arrêter tout le service ; une exception non rattrapée laisse un état incertain :
// on la consigne puis on redémarre proprement (l'hébergeur relance le processus).
process.on('unhandledRejection', (e: any) => console.error('[erreur] promesse non gérée :', e?.stack ?? e));
process.on('uncaughtException', (e) => {
  console.error('[erreur] exception non rattrapée :', e?.stack ?? e);
  try { closeDb(); } finally { process.exit(1); }
});

// Arrêt propre (Ctrl+C, docker stop) : plus de tâches planifiées, connexions temps réel fermées, base refermée (WAL vidé).
// Avec le stockage distant, dernière copie de la base avant de la refermer.
// Au-delà de 10 s (25 s avec stockage distant), on sort quand même.
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log('\nArrêt…');
    stopScheduler();
    closeRealtime();
    setTimeout(() => process.exit(1), cloudEnabled() ? 25_000 : 10_000).unref();
    server.close(async () => {
      try { await flushCloud(); } catch (e: any) { console.error('[cloud] dernière copie impossible :', e?.message); }
      try { closeDb(); } finally { process.exit(0); }
    });
  });
}
