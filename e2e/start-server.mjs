// Serveur d'essai pour Playwright : base TEMPORAIRE neuve + données de démonstration, port 4101.
// Ne touche jamais à server/data (votre base). Lancé automatiquement par playwright.config.ts.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, '.e2e-data');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

const env = {
  ...process.env,
  NODE_ENV: 'test',                       // assouplit seulement les limites de débit
  PORT: '4101',
  PUBLIC_URL: 'http://localhost:4101',
  DATABASE_PATH: path.join(dir, 'e2e.db'),
  STORAGE_DIR: path.join(dir, 'files'),
  BACKUP_DIR: path.join(dir, 'backups'),
  AI_PROVIDER: 'none',                    // aucun appel externe : l'assistant répond par recherche documentaire
  AI_API_KEY: '',
  SMTP_URL: 'json',                       // les e-mails restent dans la file locale, lisibles par les tests
  MFA_REQUIRED_ROLES: 'aucun',
  REQUIRE_EMAIL_VERIFICATION: 'true',     // on teste le vrai parcours d'inscription
  APP_SECRET: '',
};
for (const [k, v] of Object.entries(env)) process.env[k] = v;

for (const script of ['migrate.ts', 'seed.ts']) {
  const r = spawnSync(process.execPath, [path.join(root, 'server', 'src', 'cli', script)], { env, cwd: path.join(root, 'server'), stdio: 'inherit' });
  if (r.status !== 0) { console.error(`[e2e] échec de ${script}`); process.exit(1); }
}
if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) {
  console.error("[e2e] web/dist est absent : lancez d'abord « npm run build » (ou utilisez « npm run e2e »).");
  process.exit(1);
}
await import(pathToFileURL(path.join(root, 'server', 'src', 'index.ts')).href);
