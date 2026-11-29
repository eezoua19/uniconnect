// Audit réel du site, page par page, dans le vrai Chrome de la machine (aucun téléchargement).
// À lancer contre un serveur déjà démarré sur une base de démonstration : node e2e/start-server.mjs, puis
//   node scripts/audit-site.mjs [http://localhost:4101]
// Mesure, pour chaque page et chaque rôle, sur ordinateur (1280 px) et sur téléphone (375 px) :
//   - débordement horizontal (la page « glisse » de côté) et l'élément fautif ;
//   - erreurs JavaScript, erreurs de console, requêtes en échec (4xx/5xx) ;
//   - texte trop petit (< 12 px), cibles tactiles trop petites sur téléphone (< 24 px, WCAG 2.2 critère 2.5.8) ;
//   - images sans texte alternatif ;
// puis les indicateurs Core Web Vitals (FCP, LCP, CLS, blocage) de quelques pages, sur un téléphone modeste simulé
// (processeur ralenti 4×, réseau « 4G lente »). Résultat : un rapport JSON + un résumé lisible.
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:4101';
const PASSWORD = 'UniConnect2026!';
const COMMON = ['/', '/learn', '/learn/devoirs', '/trouve', '/campus', '/chat', '/planning', '/groupes', '/assistant', '/carte', '/carte-etudiant', '/presence', '/progression', '/evenements', '/opportunites', '/support', '/support/nouveau', '/profil'];
const ROLES = {
  'etudiant1@demo.uniconnect.ci': COMMON,
  'prof.diarra@demo.uniconnect.ci': ['/', '/learn', '/planning', '/presence/enseignant', '/groupes'],
  'scolarite@demo.uniconnect.ci': ['/', '/admin/gestion', '/support'],
  'admin@demo.uniconnect.ci': ['/', '/admin', '/admin/gestion'],
  'super.admin@demo.uniconnect.ci': ['/super'],
};
const PUBLIC = ['/connexion', '/inscription', '/mot-de-passe-oublie', '/confidentialite', '/conditions', '/cookies', '/page-inconnue'];
const VIEWPORTS = { ordinateur: { width: 1280, height: 800 }, telephone: { width: 375, height: 760 } };

const findings = [];
const linkSeen = new Map();   // adresses internes rencontrées, par compte : visitées ensuite une à une
const add = (f) => findings.push(f);

async function inspect(page, label, vp) {
  await page.waitForTimeout(700);
  return page.evaluate((isPhone) => {
    const out = { overflow: null, smallText: [], smallTargets: [], noAlt: [], links: [], unsafeExternal: [] };
    const vw = document.documentElement.clientWidth;
    if (document.scrollingElement.scrollWidth > vw + 1) {
      // l'élément le plus profond qui dépasse à droite
      let worst = null;
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > vw + 1 && getComputedStyle(el).position !== 'fixed') worst = el;
      }
      out.overflow = { scrollWidth: document.scrollingElement.scrollWidth, vw, el: worst ? describe(worst) : '?' };
    }
    const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; };
    function describe(el) {
      const t = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}${t ? ` « ${t} »` : ''}`;
    }
    const seen = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (!el.childNodes.length) continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      if (!hasText || !visible(el)) continue;
      if (el.closest('[aria-hidden="true"], .sr-only, .visually-hidden')) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 12) { const d = `${describe(el)} (${fs}px)`; if (!seen.has(d)) { seen.add(d); out.smallText.push(d); } }
    }
    if (isPhone) {
      for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch]')) {
        if (!visible(el) || el.closest('[aria-hidden="true"]')) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > 4000) continue;
        // exception WCAG : lien au fil du texte
        if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement && /P|LI|SPAN|TD/.test(el.parentElement.tagName)) continue;
        if (r.width < 24 || r.height < 24) out.smallTargets.push(`${describe(el)} (${Math.round(r.width)}×${Math.round(r.height)})`);
      }
    }
    for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt')) out.noAlt.push(img.src.slice(-60));
    for (const a of document.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (/^(mailto:|tel:|#|javascript:)/i.test(href)) { if (/^javascript:/i.test(href)) out.unsafeExternal.push(`${href} (lien javascript:)`); continue; }
      let u; try { u = new URL(href, location.href); } catch { out.links.push({ href, bad: 'adresse invalide' }); continue; }
      if (u.origin === location.origin) out.links.push({ href: u.pathname });
      else if (!/noopener/.test(a.rel) && a.target === '_blank') out.unsafeExternal.push(`${u.href} (target=_blank sans rel=noopener)`);
    }
    return out;
  }, vp === 'telephone');
}

async function auditAs(browser, email, routes) {
  for (const [vp, size] of Object.entries(VIEWPORTS)) {
    const ctx = await browser.newContext({ viewport: size, locale: 'fr-FR', timezoneId: 'Africa/Abidjan', isMobile: vp === 'telephone', hasTouch: vp === 'telephone' });
    const page = await ctx.newPage();
    let current = '';
    page.on('pageerror', (e) => add({ type: 'erreur JS', vp, who: email ?? 'public', route: current, detail: e.message }));
    page.on('console', (m) => { if (m.type() === 'error') add({ type: 'console', vp, who: email ?? 'public', route: current, detail: m.text().slice(0, 200) }); });
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(BASE)) add({ type: `HTTP ${r.status()}`, vp, who: email ?? 'public', route: current, detail: r.url().replace(BASE, '') }); });
    if (email) {
      const r = await page.request.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD }, headers: { origin: BASE } });
      if (r.status() !== 200) throw new Error(`connexion ${email} : ${r.status()}`);
    }
    for (const route of routes) {
      current = route;
      await page.goto(BASE + route, { waitUntil: 'networkidle' });
      const res = await inspect(page, route, vp);
      const who = email ?? 'public';
      if (res.overflow) add({ type: 'débordement horizontal', vp, who, route, detail: `${res.overflow.scrollWidth}px pour ${res.overflow.vw}px — ${res.overflow.el}` });
      for (const t of res.smallText) add({ type: 'texte < 12px', vp, who, route, detail: t });
      for (const t of res.smallTargets) add({ type: 'cible tactile < 24px', vp, who, route, detail: t });
      for (const t of res.noAlt) add({ type: 'image sans alt', vp, who, route, detail: t });
      for (const t of res.unsafeExternal) add({ type: 'lien externe risqué', vp, who, route, detail: t });
      for (const l of res.links) { if (l.bad) add({ type: 'lien cassé', vp, who, route, detail: l.bad }); else if (vp === 'ordinateur') (linkSeen.get(email ?? 'public') ?? linkSeen.set(email ?? 'public', new Set()).get(email ?? 'public')).add(l.href); }
    }
    await ctx.close();
  }
}

/** Visite chaque adresse interne rencontrée (avec le même compte) : une page « introuvable » ou un écran d'erreur est un lien cassé. */
async function verifyLinks(browser) {
  for (const [who, hrefs] of linkSeen) {
    const email = who === 'public' ? null : who;
    const ctx = await browser.newContext({ viewport: VIEWPORTS.ordinateur, locale: 'fr-FR' });
    await ctx.addInitScript(() => { try { localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })); } catch {} });
    const page = await ctx.newPage();
    if (email) await page.request.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD }, headers: { origin: BASE } });
    for (const href of hrefs) {
      if (/^\/(api|socket\.io|icons|verifier)/.test(href) || /\.(png|svg|webmanifest|txt|xml)$/.test(href)) continue;
      try { await page.goto(BASE + href, { waitUntil: 'domcontentloaded' }); }
      catch (e) { if (/Download is starting/.test(String(e))) continue; add({ type: 'lien cassé', vp: 'ordinateur', who, route: '(lien)', detail: href + ' : ' + String(e).slice(0, 120) }); continue; }   // un téléchargement est un lien valable
      await page.waitForTimeout(500);
      const t = await page.locator('body').innerText();
      if (/Page introuvable|a rencontré un problème/.test(t) && !/\/page-inconnue/.test(href)) add({ type: 'lien cassé', vp: 'ordinateur', who, route: '(lien)', detail: href });
    }
    await ctx.close();
  }
}

async function vitals(browser, email, route) {
  const ctx = await browser.newContext({ viewport: VIEWPORTS.telephone, isMobile: true, hasTouch: true, locale: 'fr-FR' });
  const page = await ctx.newPage();
  if (email) await page.request.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD }, headers: { origin: BASE } });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  // profil « 4G lente » de Lighthouse : 150 ms aller-retour, 1,6 Mb/s descendant, 750 kb/s montant ; processeur 4× plus lent
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    window.__v = { lcp: 0, cls: 0, tbt: 0 };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.tbt += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true });
  });
  let bytes = 0;
  page.on('response', async (r) => { const h = await r.allHeaders().catch(() => ({})); bytes += Number(h['content-length'] ?? 0); });
  const t0 = Date.now();
  await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 90_000 });
  const load = Date.now() - t0;
  await page.waitForTimeout(1500);
  const v = await page.evaluate(() => ({ ...window.__v, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0 }));
  await ctx.close();
  return { route, who: email ? email.split('@')[0] : 'public', fcp: Math.round(v.fcp), lcp: Math.round(v.lcp), cls: Number(v.cls.toFixed(3)), tbt: Math.round(v.tbt), networkIdle: load, ko: Math.round(bytes / 1024) };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  await auditAs(browser, null, PUBLIC);
  for (const [email, routes] of Object.entries(ROLES)) await auditAs(browser, email, routes);
  await verifyLinks(browser);
  const perf = [];
  for (const [email, route] of [[null, '/connexion'], ['etudiant1@demo.uniconnect.ci', '/'], ['etudiant1@demo.uniconnect.ci', '/planning'], ['etudiant1@demo.uniconnect.ci', '/chat']]) perf.push(await vitals(browser, email, route));
  fs.mkdirSync('.e2e-data', { recursive: true });
  fs.writeFileSync('.e2e-data/audit.json', JSON.stringify({ findings, perf }, null, 2));
  const groups = {};
  for (const f of findings) (groups[f.type] ??= []).push(f);
  console.log(`\n=== Audit de ${BASE} : ${findings.length} constat(s) ===`);
  for (const [type, list] of Object.entries(groups)) {
    console.log(`\n## ${type} (${list.length})`);
    const uniq = [...new Set(list.map((f) => `[${f.vp}] ${f.route} — ${f.detail}`))];
    for (const l of uniq.slice(0, 40)) console.log('  ' + l);
    if (uniq.length > 40) console.log(`  … ${uniq.length - 40} de plus (voir .e2e-data/audit.json)`);
  }
  console.log('\n## Core Web Vitals (téléphone modeste simulé : CPU 4× plus lent, 4G lente, cache vide)');
  console.table(perf);
  console.log('Seuils « bons » de Google : FCP ≤ 1800 ms, LCP ≤ 2500 ms, CLS ≤ 0,1, blocage total ≤ 200 ms.');
} finally {
  await browser.close();
}
