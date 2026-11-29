// Démo PUBLIQUE de UniConnect, isolée de votre vraie base : npm run demo:public
//
// - Base TEMPORAIRE neuve + données de démonstration dans .demo-public/ (jamais server/data : votre compte réel n'y est pas).
// - Mot de passe de démonstration ALÉATOIRE (écrit dans .demo-public/mot-de-passe.txt), inscriptions fermées, e-mails non envoyés.
// - Assistant IA : utilise la clé de server/.env si elle existe (elle reste côté serveur, jamais envoyée au navigateur).
// - Option --reset : repart d'une base de démonstration vierge (sinon la base de la session précédente est conservée).
// Chaîne complète : tunnel public → relais (npm run demo:proxy, port 4200) → cette application (port 4201). Voir docs/DEMO_EN_LIGNE.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const url = arg('url', 'https://demo.invalid');   // sans importance pour la démo : e-mails désactivés, QR et CSRF suivent l'adresse réelle
const port = arg('port', '4201');                 // le relais (scripts/demo-proxy.mjs) écoute sur 4200 et transmet ici
if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) { console.error('Usage : npm run demo:public [-- --port 4201] [--reset] [--url https://adresse-publique]'); process.exit(1); }
if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) { console.error('web/dist est absent : lancez d\'abord « npm run build ».'); process.exit(1); }

const dir = path.join(root, '.demo-public');
const dbFile = path.join(dir, 'demo.db');
const pwFile = path.join(dir, 'mot-de-passe.txt');
const secretFile = path.join(dir, 'secret.txt');
if (process.argv.includes('--reset')) fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

const rnd = (n) => crypto.randomBytes(n).toString('base64url').replace(/[-_]/g, 'x');
const fresh = !fs.existsSync(dbFile);
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(48).toString('base64'));
if (!fs.existsSync(pwFile)) fs.writeFileSync(pwFile, `Demo-${rnd(9)}-2026!`);
const demoPw = fs.readFileSync(pwFile, 'utf8').trim();

const env = {
  ...process.env,
  PORT: port, PUBLIC_URL: url, TRUST_PROXY: '1',
  DATABASE_PATH: dbFile, STORAGE_DIR: path.join(dir, 'files'), BACKUP_DIR: path.join(dir, 'backups'),
  APP_SECRET: fs.readFileSync(secretFile, 'utf8').trim(),
  ALLOW_REGISTRATION: 'false', REQUIRE_EMAIL_VERIFICATION: 'false', SMTP_URL: 'json', MFA_REQUIRED_ROLES: 'aucun',
};
const cli = (script, extra = {}) => {
  const r = spawnSync(process.execPath, ['--env-file-if-exists=.env', path.join(root, 'server', 'src', 'cli', script)], { env: { ...env, ...extra, NODE_ENV: 'development' }, cwd: path.join(root, 'server'), stdio: 'inherit' });
  if (r.status !== 0) { console.error(`[démo] échec de ${script}`); process.exit(1); }
};
if (fresh) { cli('migrate.ts'); cli('seed.ts'); cli('demo-password.ts', { DEMO_PW: demoPw }); }

console.log(`\n[démo] UniConnect démarre sur le port ${port}, adresse publique : ${url}`);
console.log(`[démo] mot de passe de tous les comptes de démonstration : voir ${path.relative(root, pwFile)}\n`);
const srv = spawn(process.execPath, ['--env-file-if-exists=.env', path.join(root, 'server', 'src', 'index.ts')], { env: { ...env, NODE_ENV: 'production' }, cwd: path.join(root, 'server'), stdio: 'inherit' });
srv.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => srv.kill());
