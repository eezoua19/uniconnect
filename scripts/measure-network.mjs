// Mesure l'ouverture de l'application sur un téléphone, avec un réseau et un processeur BRIDÉS : node scripts/measure-network.mjs
// Vrai Chrome (émulation mobile 390×844, processeur ralenti ×4), vrai serveur en mode production sur une base temporaire.
// Par profil réseau : 1) page de connexion à froid, 2) connexion, 3) tableau de bord à froid (session conservée, cache vide),
// 4) revisite avec cache chaud. Relevés : plus grand élément affiché (LCP), fin du chargement, octets reçus.
// Les chiffres viennent d'un réseau SIMULÉ sur cette machine (latence + débit imposés), pas d'un vrai réseau mobile.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-net-'));
const PORT = 4105, BASE = `http://localhost:${PORT}`;
const env = { ...process.env, NODE_ENV: 'production', PORT: String(PORT), PUBLIC_URL: BASE, DATABASE_PATH: path.join(dir, 'n.db'), STORAGE_DIR: path.join(dir, 'f'), BACKUP_DIR: path.join(dir, 'b'),
  AI_PROVIDER: 'none', SMTP_URL: 'json', MFA_REQUIRED_ROLES: 'aucun', REQUIRE_EMAIL_VERIFICATION: 'true', APP_SECRET: 'x'.repeat(48), TRUST_PROXY: '0', BACKUP_EVERY_HOURS: '0' };
for (const s of ['migrate.ts', 'seed.ts']) {
  const r = spawnSync(process.execPath, [path.join(root, 'server/src/cli', s)], { env: { ...env, NODE_ENV: 'test' }, cwd: path.join(root, 'server'), stdio: 'ignore' });
  if (r.status !== 0) { console.error(`échec de ${s}`); process.exit(1); }
}
const srv = spawn(process.execPath, [path.join(root, 'server/src/index.ts')], { env, cwd: path.join(root, 'server'), stdio: 'ignore' });
let ok = false;
for (let i = 0; i < 80 && !ok; i++) { try { ok = (await fetch(BASE + '/api/health')).ok; } catch { await new Promise((r) => setTimeout(r, 400)); } }
if (!ok) { srv.kill(); console.error('serveur non démarré'); process.exit(1); }

const KB = 1024;
const PROFILES = [
  { name: '3G lente   (400 kb/s, 400 ms)', down: 400 * 1000 / 8, up: 400 * 1000 / 8, latency: 400 },
  { name: '3G rapide  (1,6 Mb/s, 560 ms)', down: 1600 * 1000 / 8, up: 750 * 1000 / 8, latency: 562 },
  { name: '4G         (9 Mb/s, 170 ms)', down: 9000 * 1000 / 8, up: 4500 * 1000 / 8, latency: 170 },
];
const fmt = (ms) => (ms / 1000).toFixed(1).padStart(5) + ' s';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const rows = [];
try {
  for (const prof of PROFILES) {
    const open = async (storageState) => {
      const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState });
      await ctx.addInitScript(() => {
        window.__lcp = 0;
        try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch { /* non pris en charge */ }
      });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable');
      const m = { bytes: 0 };
      cdp.on('Network.loadingFinished', (e) => { m.bytes += e.encodedDataLength; });
      await cdp.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: prof.down, uploadThroughput: prof.up, latency: prof.latency });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const visit = async (url, ready) => {
        m.bytes = 0; const t0 = Date.now();
        await page.goto(url, { waitUntil: 'load', timeout: 180_000 });
        if (ready) await ready(page);
        await page.waitForLoadState('networkidle', { timeout: 180_000 }).catch(() => {});
        return { total: Date.now() - t0, lcp: Math.round(await page.evaluate(() => window.__lcp).catch(() => 0)), kb: Math.round(m.bytes / KB) };
      };
      return { ctx, page, m, visit };
    };
    // 1) toute première visite : rien en cache, pas de service worker. 2) connexion.
    const first = await open();
    const login = await first.visit(BASE + '/connexion', (pg) => pg.getByLabel('Adresse e-mail').waitFor({ timeout: 180_000 }));
    await first.page.getByRole('button', { name: 'Refuser' }).click({ timeout: 5000 }).catch(() => {});
    await first.page.getByLabel('Adresse e-mail').fill('etudiant1@demo.uniconnect.ci');
    await first.page.getByLabel('Mot de passe').fill('UniConnect2026!');
    first.m.bytes = 0; const t0 = Date.now();
    await first.page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await first.page.waitForURL(BASE + '/', { timeout: 180_000 });
    await first.page.waitForLoadState('networkidle', { timeout: 180_000 }).catch(() => {});
    const signin = { total: Date.now() - t0, kb: Math.round(first.m.bytes / KB) };
    const state = await first.ctx.storageState();
    // 3) revisite sur le même téléphone (cache et service worker présents)
    const warm = await first.visit(BASE + '/', (pg) => pg.locator('main, #root').first().waitFor({ timeout: 180_000 }));
    await first.ctx.close();
    // 4) session déjà ouverte mais cache vide (ex. nouvel appareil de la même personne, ou cache effacé)
    const second = await open(state);
    const cold = await second.visit(BASE + '/', (pg) => pg.locator('main, #root').first().waitFor({ timeout: 180_000 }));
    await second.ctx.close();
    rows.push({ prof, login, signin, cold, warm });
  }
} finally { await browser.close(); srv.kill(); await new Promise((r) => setTimeout(r, 300)); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* fichier encore tenu : sans importance */ } }

console.log('\nOuverture sur téléphone (390×844, processeur ×4 plus lent, réseau simulé)\n');
for (const { prof, login, signin, cold, warm } of rows) {
  console.log(prof.name);
  console.log(`  1ʳᵉ visite, page de connexion: affichée en ${fmt(login.lcp)} (LCP), chargement fini en ${fmt(login.total)}, ${login.kb} Ko reçus`);
  console.log(`  connexion (clic → tableau)   : ${fmt(signin.total)}, ${signin.kb} Ko reçus`);
  console.log(`  tableau de bord, cache vide  : ${fmt(cold.lcp)} (LCP), fini en ${fmt(cold.total)}, ${cold.kb} Ko reçus`);
  console.log(`  revisite (cache + service worker): ${fmt(warm.lcp)} (LCP), fini en ${fmt(warm.total)}, ${warm.kb} Ko reçus`);
}
