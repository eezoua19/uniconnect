// Vérification en conditions de PRODUCTION (NODE_ENV=production : CSP stricte, cookies « Secure », HSTS si HTTPS forcé).
// Les tests e2e tournent en mode « test » (CSP désactivée) : ce script comble ce trou. Il démarre le vrai serveur sur une base
// temporaire (port 4102), parcourt l'application dans le vrai Chrome et signale toute violation de la politique de sécurité.
//   node scripts/check-prod.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, '.e2e-data-prod');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const BASE = 'http://localhost:4102';
const env = {
  ...process.env, NODE_ENV: 'production', PORT: '4102', PUBLIC_URL: BASE,
  DATABASE_PATH: path.join(dir, 'p.db'), STORAGE_DIR: path.join(dir, 'files'), BACKUP_DIR: path.join(dir, 'backups'),
  AI_PROVIDER: 'none', SMTP_URL: 'json', MFA_REQUIRED_ROLES: 'aucun', REQUIRE_EMAIL_VERIFICATION: 'true',
  APP_SECRET: 'x'.repeat(48), TRUST_PROXY: '0',
};
for (const s of ['migrate.ts', 'seed.ts']) {
  // le semis refuse (à juste titre) de tourner en production : on prépare la base de démonstration en mode « test », puis on lance le serveur en production
  const r = spawnSync(process.execPath, [path.join(root, 'server/src/cli', s)], { env: { ...env, NODE_ENV: 'test' }, cwd: path.join(root, 'server'), stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}
const srv = spawn(process.execPath, [path.join(root, 'server/src/index.ts')], { env, cwd: path.join(root, 'server'), stdio: 'ignore' });
const stop = () => { try { srv.kill(); } catch { /* déjà arrêté */ } };
let ok = false;
for (let i = 0; i < 60 && !ok; i++) { try { ok = (await fetch(BASE + '/api/health')).ok; } catch { await new Promise((r) => setTimeout(r, 500)); } }
if (!ok) { stop(); console.error('serveur de production non démarré'); process.exit(1); }

const problems = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ← ${e.blockedURI}`));
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`erreur JS : ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|404/.test(m.text())) problems.push(`console : ${m.text().slice(0, 160)}`); });
  // les erreurs 404/401 « Failed to load resource » n'indiquent pas laquelle : on les attribue ici, sauf la page 404 visitée exprès et /auth/me anonyme
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/page-inconnue') && !r.url().endsWith('/api/auth/me')) problems.push(`HTTP ${r.status()} : ${r.url().replace(BASE, '')}`); });
  const headers = (await fetch(BASE + '/connexion')).headers;
  const csp = headers.get('content-security-policy') ?? '';
  for (const need of ["default-src 'self'", "script-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) if (!csp.includes(need)) problems.push(`CSP : « ${need} » absent`);
  for (const h of ['x-content-type-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy']) if (!headers.get(h)) problems.push(`en-tête manquant : ${h}`);
  if (headers.get('x-powered-by')) problems.push('X-Powered-By exposé');

  await page.goto(BASE + '/connexion');
  await page.getByRole('button', { name: 'Refuser' }).click();
  await page.getByLabel('Adresse e-mail').fill('etudiant1@demo.uniconnect.ci');
  await page.getByLabel('Mot de passe').fill('UniConnect2026!');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL(BASE + '/', { timeout: 15000 }).catch(() => problems.push('connexion impossible en production (cookie Secure sur http://localhost ?)'));
  const cookies = await ctx.cookies();
  const sess = cookies.find((c) => c.name === 'uc_session');
  if (!sess) problems.push('cookie de session absent'); else { if (!sess.httpOnly) problems.push('cookie de session lisible par JS'); if (!sess.secure) problems.push('cookie de session sans « Secure » en production'); }
  for (const p of ['/', '/learn', '/planning', '/chat', '/campus', '/assistant', '/profil', '/carte', '/confidentialite', '/cookies', '/page-inconnue']) {
    await page.goto(BASE + p); await page.waitForTimeout(900);
    const viol = await page.evaluate(() => window.__csp);
    for (const v of viol) problems.push(`CSP violée sur ${p} : ${v}`);
  }
  // Interaction : l'assistant et le thème (styles/scripts dynamiques)
  await page.goto(BASE + '/campus');
  await page.locator('.mascot').click().catch(() => {});
  await page.waitForTimeout(600);
  for (const v of await page.evaluate(() => window.__csp)) problems.push(`CSP violée (assistant) : ${v}`);
  console.log('CSP servie :', csp);
} finally { await browser.close(); stop(); }
console.log(problems.length ? `\n${problems.length} problème(s) :\n- ` + [...new Set(problems)].join('\n- ') : '\nProduction : aucune violation de CSP, en-têtes et cookie de session conformes.');
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* le serveur arrêté peut encore tenir un fichier sous Windows : sans importance */ }
process.exit(problems.length ? 1 : 0);
