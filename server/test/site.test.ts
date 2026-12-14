import './env.ts';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir } from './env.ts';
import { config } from '../src/config.ts';
import { looksLikeBot, MIN_FILL_MS } from '../src/lib/antispam.ts';

// Fausse coquille d'interface (le vrai build n'est pas requis pour ces tests) avec les mêmes marqueurs que web/index.html.
const dist = path.join(tmpDir, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><html lang="fr"><head><title>UniConnect</title>\n<meta name="description" content="x" />\n<!--seo-->\n</head><body><div id="root"></div></body></html>');
fs.mkdirSync(path.join(dist, 'icons'), { recursive: true });
fs.copyFileSync(path.resolve(import.meta.dirname, '../../web/public/icons/icon-192.png'), path.join(dist, 'icons', 'icon-192.png'));
config.webDist = dist;
config.publicUrl = 'https://uniconnect.example.org';

const { boot, as, db } = await import('./helpers.ts');

let w: Awaited<ReturnType<typeof boot>>;
before(async () => { w = await boot(); });
after(async () => { await w.close(); });

describe('robots.txt et sitemap.xml', () => {
  test('robots.txt : pages publiques autorisées, API fermée, plan du site indiqué avec l’adresse publique', async () => {
    const r = await w.client().get('/robots.txt');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /text\/plain/);
    assert.match(r.text, /Disallow: \/api\//);
    assert.match(r.text, /Allow: \/confidentialite/);
    assert.match(r.text, /Sitemap: https:\/\/uniconnect\.example\.org\/sitemap\.xml/);
    assert.doesNotMatch(r.text, /Allow: \/learn|Allow: \/admin/);
  });
  test('sitemap.xml : XML valide, adresses absolues, pages légales présentes, pages privées et « mot de passe oublié » absentes', async () => {
    const r = await w.client().get('/sitemap.xml');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /xml/);
    assert.match(r.text, /^<\?xml/);
    for (const p of ['/connexion', '/inscription', '/confidentialite', '/conditions', '/cookies']) assert.ok(r.text.includes(`<loc>https://uniconnect.example.org${p}</loc>`), p);
    assert.doesNotMatch(r.text, /\/learn|\/admin|mot-de-passe-oublie|\/api/);
  });
});

describe('Balises de référencement et de partage', () => {
  test('page publique : titre, description, canonical, Open Graph avec image absolue, index autorisé', async () => {
    const r = await w.client().get('/confidentialite');
    assert.equal(r.status, 200);
    assert.match(r.text, /<title>Politique de confidentialité | UniConnect<\/title>/);
    assert.match(r.text, /<link rel="canonical" href="https:\/\/uniconnect\.example\.org\/confidentialite" \/>/);
    assert.match(r.text, /property="og:image" content="https:\/\/uniconnect\.example\.org\/og-image\.png"/);
    assert.match(r.text, /name="twitter:card" content="summary_large_image"/);
    assert.match(r.text, /name="robots" content="index,follow"/);
    assert.doesNotMatch(r.text, /<!--seo-->/);
  });
  test('espace privé et pages sans intérêt de référencement : noindex', async () => {
    for (const p of ['/planning', '/mot-de-passe-oublie']) assert.match((await w.client().get(p)).text, /name="robots" content="noindex,nofollow"/, p);
  });
  test('adresse inconnue : code HTTP 404 (pas de « soft 404 » indexable), l’application affiche sa page d’erreur', async () => {
    const r = await w.client().get('/cette-page-n-existe-pas');
    assert.equal(r.status, 404);
    assert.match(r.text, /id="root"/);
    assert.equal((await w.client().get('/planning')).status, 200);
  });
  test('le contenu injecté est échappé (le nom de l’établissement ne peut pas casser la page)', async () => {
    db.run("INSERT INTO settings(key,value) VALUES ('institution.name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", '"><script>alert(1)</script>');
    const r = await w.client().get('/connexion');
    assert.doesNotMatch(r.text, /<script>alert/);
    assert.match(r.text, /&lt;script&gt;/);
    db.run("DELETE FROM settings WHERE key = 'institution.name'");
  });
  test('/favicon.ico renvoie l’icône de marque (image PNG), pas la page d’application', async () => {
    const res = await fetch(w.base + '/favicon.ico');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /image\/png/);
  });
});

describe('Informations légales publiques', () => {
  test('accessibles sans connexion ; ne contiennent que ce que l’établissement a renseigné', async () => {
    const empty = await w.client().get('/api/site/legal');
    assert.equal(empty.status, 200);
    assert.equal(empty.json.legal.publisher, '');
    assert.equal(empty.json.legal.host, '');
    assert.equal(empty.json.processing.aiEnabled, false);
    assert.equal(empty.json.processing.retentionDays.sessions, config.retention.sessions);
    const su = await as(w, 'super', true);
    const put = await su.put('/api/superadmin/settings', { 'legal.publisher': 'Université de Test', 'legal.host': 'Hébergeur Test (France)' });
    assert.equal(put.status, 200);
    const filled = await w.client().get('/api/site/legal');
    assert.equal(filled.json.legal.publisher, 'Université de Test');
    assert.equal(filled.json.legal.host, 'Hébergeur Test (France)');
  });
  test('aucun secret n’est exposé par cette route publique', async () => {
    const r = await w.client().get('/api/site/legal');
    assert.doesNotMatch(r.text, /api_?key|secret|password|smtp:\/\//i);
  });
});

describe('Mesure d’audience sans donnée personnelle', () => {
  test('compte des pages vues par section ; sections inconnues ignorées ; aucune donnée personnelle stockée', async () => {
    const c = w.client();
    for (const p of ['/planning', '/planning/12?x=1', '/learn/cours/3']) assert.equal((await c.post('/api/site/audience', { path: p })).status, 204);
    assert.equal((await c.post('/api/site/audience', { path: '/etrange-chemin' })).status, 204);
    const rows = db.all<any>('SELECT path, hits FROM audience_daily ORDER BY path');
    assert.deepEqual(rows.map((r: any) => [r.path, r.hits]), [['/learn', 1], ['/planning', 2]]);
    const cols = db.all<any>("SELECT name FROM pragma_table_info('audience_daily')").map((r: any) => r.name);
    assert.deepEqual(cols.sort(), ['day', 'hits', 'path']);   // ni IP, ni identifiant, ni agent utilisateur
  });
  test('un corps invalide est refusé', async () => {
    assert.equal((await w.client().post('/api/site/audience', { nope: 1 })).status, 422);
  });
  test('le résumé est réservé à l’administration (droit « settings.manage »)', async () => {
    assert.equal((await w.client().get('/api/superadmin/audience')).status, 401);
    const stu = await as(w, 'stu1');
    assert.equal((await stu.get('/api/superadmin/audience')).status, 403);
    const su = await as(w, 'super', true);
    const r = await su.get('/api/superadmin/audience?days=30');
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 3);
    assert.equal(r.json.bySection[0].path, '/planning');
  });
});

describe('Anti-spam des formulaires publics', () => {
  test('looksLikeBot : champ piège rempli = robot ; soumission trop rapide = robot seulement si le délai est contrôlé', () => {
    const t = 1_000_000;
    assert.equal(looksLikeBot({ hp_check: 'http://spam.example' }), 'honeypot');
    assert.equal(looksLikeBot({ hp_check: '   ' }), null);
    assert.equal(looksLikeBot({ _ts: t }, { timing: true }, t + MIN_FILL_MS - 1), 'too_fast');
    assert.equal(looksLikeBot({ _ts: t }, { timing: true }, t + MIN_FILL_MS), null);
    assert.equal(looksLikeBot({ _ts: t }, {}, t + 10), null);          // formulaire court : pas de contrôle de délai
    assert.equal(looksLikeBot({ _ts: 'abc' }, { timing: true }), 'too_fast');
    assert.equal(looksLikeBot({ email: 'a@b.c' }, { timing: true }), null);   // client sans formulaire (API, tests) : pas de faux positif
    assert.equal(looksLikeBot(null), null);
  });
  test('inscription par un robot : même réponse qu’une personne, mais aucun compte créé et l’événement est journalisé', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM users').n;
    const r = await w.client().post('/api/auth/register', { email: 'robot@spam.example', password: 'Abcdefgh1234', first_name: 'R', last_name: 'B', matricule: 'ROBOT1', program_id: w.ids.prog, level_id: w.ids.l2, hp_check: 'https://spam.example' });
    assert.equal(r.status, 202);
    assert.equal(r.json.pending, true);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM users').n, before);
    assert.ok(db.get<any>("SELECT id FROM audit_logs WHERE action = 'security.spam_blocked'"));
  });
  test('inscription trop rapide (formulaire envoyé en moins de 2 s) : aucun compte créé', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM users').n;
    const r = await w.client().post('/api/auth/register', { email: 'vite@spam.example', password: 'Abcdefgh1234', first_name: 'V', last_name: 'T', matricule: 'VITE01', program_id: w.ids.prog, level_id: w.ids.l2, hp_check: '', _ts: Date.now() });
    assert.equal(r.status, 202);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM users').n, before);
  });
  test('une vraie personne (formulaire rempli en plus de 2 s, champ piège vide) s’inscrit normalement', async () => {
    const r = await w.client().post('/api/auth/register', { email: 'vrai@etu.example', password: 'Abcdefgh1234', first_name: 'Vrai', last_name: 'Etu', matricule: 'REAL01', program_id: w.ids.prog, level_id: w.ids.l2, hp_check: '', _ts: Date.now() - 10_000 });
    assert.ok([201, 202].includes(r.status), String(r.status));
    assert.ok(db.get<any>("SELECT id FROM users WHERE email = 'vrai@etu.example'"));
  });
  test('mot de passe oublié par un robot : réponse normale, aucun code émis', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM auth_codes').n;
    const r = await w.client().post('/api/auth/forgot', { email: 'stu1@test.ci', hp_check: 'x' });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM auth_codes').n, before);
  });
});

describe('En-têtes de sécurité', () => {
  test('Permissions-Policy : géolocalisation et paiement fermés, caméra et micro réservés au site (appels vidéo)', async () => {
    const r = await w.client().get('/api/health');
    const pp = r.headers.get('permissions-policy') ?? '';
    assert.match(pp, /camera=\(self\)/); assert.match(pp, /geolocation=\(\)/); assert.match(pp, /microphone=\(self\)/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
  });
});

describe('Redirection HTTPS', () => {
  test('avec FORCE_HTTPS : HTTP redirigé vers l’adresse PUBLIQUE configurée (jamais l’en-tête Host), HTTPS accepté, sonde de santé exemptée, écriture en clair refusée', async () => {
    const saved = { f: config.forceHttps, t: config.trustProxy };
    config.forceHttps = true; config.trustProxy = 1;
    const { createApp } = await import('../src/app.ts');
    const server = http.createServer(createApp());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    try {
      const red = await fetch(base + '/connexion?a=1', { redirect: 'manual', headers: { host: 'evil.example' } });
      assert.equal(red.status, 308);
      assert.equal(red.headers.get('location'), 'https://uniconnect.example.org/connexion?a=1');
      const ok = await fetch(base + '/connexion', { redirect: 'manual', headers: { 'x-forwarded-proto': 'https' } });
      assert.equal(ok.status, 200);
      assert.match(ok.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
      assert.equal((await fetch(base + '/api/health', { redirect: 'manual' })).status, 200);
      const post = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', redirect: 'manual' });
      assert.equal(post.status, 403);
      assert.equal((await post.json() as any).error.code, 'https_required');
    } finally {
      config.forceHttps = saved.f; config.trustProxy = saved.t;
      server.closeAllConnections?.(); await new Promise((r) => server.close(r));
    }
  });
});

describe('Sonde de session', () => {
  test('/auth/session répond 200 « anonyme » sans connexion (pas de 401 dans la console du navigateur), et l’identité une fois connecté', async () => {
    const anon = await w.client().get('/api/auth/session');
    assert.equal(anon.status, 200);
    assert.deepEqual(anon.json, { anonymous: true });
    assert.equal((await w.client().get('/api/auth/me')).status, 401, '/me reste strict');
    const stu = await as(w, 'stu1');
    const me = await stu.get('/api/auth/session');
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, 'stu1@test.ci');
  });
});
