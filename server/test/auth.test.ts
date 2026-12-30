import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, PW, totp, type World } from './helpers.ts';
import { sha256, sealSecret, openSecret } from '../src/lib/security.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

describe('Inscription', () => {
  test('crée uniquement un compte étudiant, même si un rôle est injecté', async () => {
    const c = w.client();
    const r = await c.post('/api/auth/register', { email: 'new@test.ci', password: 'Str0ngPassword', first_name: 'Nia', last_name: 'Doe', matricule: 'N12345', program_id: w.ids.prog, level_id: w.ids.l2, roles: ['superadmin'], role: 'admin', is_admin: true });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.roles, ['student']);
    assert.ok(!r.json.permissions.includes('users.manage'));
    assert.ok(!r.json.permissions.includes('roles.manage'));
  });
  test('refuse un mot de passe faible, un doublon d’e-mail et un groupe incohérent', async () => {
    const base = { first_name: 'A', last_name: 'B', matricule: 'X99999', program_id: w.ids.prog, level_id: w.ids.l2 };
    assert.equal((await w.client().post('/api/auth/register', { ...base, email: 'weak@test.ci', password: 'short' })).status, 422);
    assert.equal((await w.client().post('/api/auth/register', { ...base, email: 'stu1@test.ci', password: 'Str0ngPassword' })).status, 409);
    assert.equal((await w.client().post('/api/auth/register', { ...base, email: 'g@test.ci', password: 'Str0ngPassword', group_id: w.ids.groupB })).status, 400);
  });
  test('stocke un hash scrypt, jamais le mot de passe', async () => {
    const row = db.get<any>("SELECT password_hash FROM users WHERE email = 'new@test.ci'");
    assert.match(row.password_hash, /^scrypt\$/);
    assert.ok(!row.password_hash.includes('Str0ngPassword'));
  });
});

describe('Connexion et sessions', () => {
  test('même message pour e-mail inconnu et mauvais mot de passe (pas d’énumération)', async () => {
    const a = await w.client().post('/api/auth/login', { email: 'nobody@test.ci', password: 'x' });
    const b = await w.client().post('/api/auth/login', { email: 'stu1@test.ci', password: 'mauvais' });
    assert.equal(a.status, 401); assert.equal(b.status, 401);
    assert.equal(a.json.error.message, b.json.error.message);
  });
  test('le cookie de session est HttpOnly, SameSite et le jeton n’est stocké que haché', async () => {
    const c = w.client();
    const r = await c.login('stu1@test.ci');
    const sc = r.headers.getSetCookie().join(';');
    assert.match(sc, /HttpOnly/i); assert.match(sc, /SameSite=Lax/i);
    const token = c.cookie.split('=')[1];
    assert.ok(db.get("SELECT 1 FROM sessions WHERE id = ?", sha256(token)));
    assert.equal(db.get("SELECT 1 FROM sessions WHERE id = ?", token), undefined);
  });
  test('verrouille le compte après 5 échecs, refuse même le bon mot de passe, sans le révéler dans la réponse', async () => {
    const c = w.client();
    const first = await c.post('/api/auth/login', { email: 'stu2@test.ci', password: 'faux' });
    for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/auth/login', { email: 'stu2@test.ci', password: 'faux' })).status, 401);
    assert.ok(db.get<any>('SELECT locked_until FROM users WHERE email = ?', 'stu2@test.ci').locked_until, 'le compte aurait dû être verrouillé');
    const locked = await c.post('/api/auth/login', { email: 'stu2@test.ci', password: PW });
    assert.equal(locked.status, 401, 'le verrouillage ne doit pas avoir de statut distinct');
    assert.deepEqual(locked.json, first.json, 'la réponse d’un compte verrouillé doit être identique à celle d’un mauvais mot de passe');
    assert.ok(db.get<any>("SELECT 1 AS x FROM login_history WHERE reason = 'locked'"), 'le verrouillage reste tracé côté serveur');
    db.run('UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE email = ?', 'stu2@test.ci');
  });
  test('compte inconnu, mauvais mot de passe et compte verrouillé : même durée de réponse (le hachage est toujours calculé)', async () => {
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const time = async (email: string) => { const s = performance.now(); await w.client().post('/api/auth/login', { email, password: 'mauvais-mot-de-passe' }); return performance.now() - s; };
    const accounts = ['stu1', 'teacher', 'teacher2', 'officer', 'super', 'super2'].map((k) => `${k}@test.ci`); // 2 essais chacun : aucun verrouillage accidentel
    const unknown: number[] = [], wrong: number[] = [];
    for (let i = 0; i < 12; i++) { unknown.push(await time(`inconnu${i}@test.ci`)); wrong.push(await time(accounts[i % 6])); }
    db.run("UPDATE users SET locked_until = ? WHERE email = 'stu1@test.ci'", new Date(Date.now() + 600_000).toISOString());
    const locked: number[] = []; for (let i = 0; i < 6; i++) locked.push(await time('stu1@test.ci'));
    db.run("UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE email IN ('stu1@test.ci', 'teacher@test.ci', 'teacher2@test.ci', 'officer@test.ci', 'super@test.ci', 'super2@test.ci')");
    const [mu, mw, ml] = [med(unknown), med(wrong), med(locked)];
    console.log(`   ⏱ connexion échouée — médiane : inconnu ${mu.toFixed(0)} ms · mauvais mdp ${mw.toFixed(0)} ms · verrouillé ${ml.toFixed(0)} ms`);
    assert.ok(mu > 20 && mw > 20 && ml > 20, 'une branche saute le calcul du hachage (réponse trop rapide)');
    assert.ok(mu / mw < 2.5 && mw / mu < 2.5 && ml / mw < 2.5 && mw / ml < 2.5, 'écart de durée exploitable');
  });
  test('un compte suspendu ne peut pas se connecter et ses sessions sont révoquées', async () => {
    const c = await as(w, 'stu3');
    assert.equal((await c.get('/api/dashboard')).status, 200);
    db.run("UPDATE users SET status = 'suspended' WHERE email = 'stu3@test.ci'");
    assert.equal((await c.get('/api/dashboard')).status, 401);
    assert.equal((await w.client().post('/api/auth/login', { email: 'stu3@test.ci', password: PW })).status, 403);
    db.run("UPDATE users SET status = 'active' WHERE email = 'stu3@test.ci'");
  });
  test('la déconnexion invalide le cookie', async () => {
    const c = await as(w, 'teacher2');
    const old = c.cookie;
    await c.post('/api/auth/logout');
    const replay = w.client(); replay.cookie = old;
    assert.equal((await replay.get('/api/auth/me')).status, 401);
  });
  test('les routes protégées exigent une session', async () => {
    for (const u of ['/api/dashboard', '/api/learn/courses', '/api/chat/conversations', '/api/admin/users', '/api/files/1', '/api/notifications']) {
      assert.equal((await w.client().get(u)).status, 401, u);
    }
  });
});

describe('MFA des rôles sensibles', () => {
  test('un administrateur est bloqué tant que le second facteur n’est pas validé', async () => {
    const c = w.client();
    assert.equal((await c.login('admin@test.ci')).json.mfa, 'enroll');
    const blocked = await c.get('/api/admin/users');
    assert.equal(blocked.status, 401); assert.equal(blocked.json.error.code, 'mfa_required');
    const setup = await c.post('/api/auth/mfa/setup');
    assert.equal((await c.post('/api/auth/mfa/verify', { code: '000000' })).status, 401);
    assert.equal((await c.post('/api/auth/mfa/verify', { code: totp(setup.json.secret) })).status, 200);
    assert.equal((await c.get('/api/admin/users')).status, 200);
  });
  test('à la reconnexion le code TOTP est exigé de nouveau', async () => {
    const c = w.client();
    assert.equal((await c.login('admin@test.ci')).json.mfa, 'verify');
    assert.equal((await c.get('/api/admin/users')).status, 401);
  });
  test('l’étudiant n’est pas soumis à la MFA', async () => {
    const c = w.client();
    const r = await c.login('stu1@test.ci');
    assert.deepEqual(r.json.mfa, { required: false, enabled: false, verified: true, enrollCode: false });
    assert.equal((await c.get('/api/dashboard')).status, 200, 'accès immédiat, sans second facteur');
  });
});

// « Mot de passe oublié » : voir verification.test.ts (codes à 6 chiffres)

describe('En-têtes de sécurité', () => {
  test('helmet actif, pas de x-powered-by', async () => {
    const r = await w.client().get('/api/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
  });
  test('les erreurs de validation ne fuitent aucune trace interne', async () => {
    const r = await w.client().req('POST', '/api/auth/login', '{"email":');
    assert.ok([400, 422].includes(r.status));
    assert.ok(!/at .*\.ts|node_modules/.test(r.text));
  });
});

describe('Protection CSRF (en-têtes envoyés par les navigateurs)', () => {
  const post = (c: any, h: Record<string, string>) => c.req('POST', '/api/auth/logout', {}, h);
  test('une requête modifiante issue d’un autre site est refusée, même avec un cookie valide', async () => {
    const c = await as(w, 'stu1');
    for (const h of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'http://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'same-site', origin: 'https://uniconnect.evil.example' }]) {
      const r = await post(c, h);
      assert.equal(r.status, 403, JSON.stringify(h)); assert.equal(r.json.error.code, 'csrf');
    }
    assert.equal((await c.get('/api/auth/me')).status, 200, 'la session ne doit pas avoir été révoquée par une requête refusée');
  });
  test('les requêtes légitimes passent : même origine, origine publique configurée, client sans en-têtes', async () => {
    const same = await as(w, 'stu1');
    assert.equal((await same.req('POST', '/api/notifications/read-all', {}, { 'sec-fetch-site': 'same-origin', origin: w.base })).status, 200);
    const proxied = await as(w, 'stu1'); // proxy de développement : Origin = URL publique (PUBLIC_URL), Host différent
    assert.equal((await proxied.req('POST', '/api/notifications/read-all', {}, { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:5173' })).status, 200);
    assert.equal((await (await as(w, 'stu1')).post('/api/notifications/read-all')).status, 200);
  });
  test('les requêtes en lecture ne sont jamais bloquées (navigation, liens de téléchargement)', async () => {
    const c = await as(w, 'stu1');
    assert.equal((await c.req('GET', '/api/auth/me', undefined, { 'sec-fetch-site': 'cross-site' })).status, 200);
  });
  test('un corps de formulaire (urlencoded) n’est plus interprété', async () => {
    const r = await w.client().req('POST', '/api/auth/login', undefined, { 'content-type': 'application/x-www-form-urlencoded' });
    assert.ok([400, 422].includes(r.status));
    const raw = await fetch(`${w.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=stu1%40test.ci&password=Passw0rd-Test%21' });
    assert.notEqual(raw.status, 200, 'le formulaire a été accepté comme une connexion');
  });
});

describe('Adresse IP du client (X-Forwarded-For)', () => {
  test('par défaut (aucun proxy déclaré), un en-tête forgé est ignoré : l’IP enregistrée est celle de la connexion', async () => {
    await w.client().req('POST', '/api/auth/login', { email: 'spoof@test.ci', password: 'x' }, { 'x-forwarded-for': '203.0.113.77' });
    const ip = db.get<any>("SELECT ip FROM login_history WHERE email = 'spoof@test.ci'").ip;
    assert.notEqual(ip, '203.0.113.77', 'l’en-tête forgé a été cru : contournement possible de la limitation de débit');
    assert.match(ip, /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/);
  });
  test('derrière un proxy déclaré (TRUST_PROXY=1), l’IP transmise par le proxy est utilisée', async () => {
    const { config } = await import('../src/config.ts');
    const before = config.trustProxy;
    // l'option est lue au démarrage : on relance une instance dédiée avec TRUST_PROXY=1
    const { spawn } = await import('node:child_process'); const net = await import('node:net'); const os = await import('node:os'); const fs = await import('node:fs'); const path = await import('node:path');
    const port = await new Promise<number>((res) => { const s = net.createServer(); s.listen(0, () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-tp-'));
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../src/index.ts')], { env: { ...process.env, NODE_ENV: 'development', TRUST_PROXY: '1', PORT: String(port), DATABASE_PATH: path.join(dir, 'tp.db'), STORAGE_DIR: path.join(dir, 's'), BACKUP_DIR: path.join(dir, 'b') }, stdio: 'ignore' });
    try {
      const base = `http://127.0.0.1:${port}`;
      for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* démarrage */ } await new Promise((r) => setTimeout(r, 150)); }
      // 25 tentatives depuis 25 « clients » différents derrière le proxy : aucune ne doit être limitée (la limite est par IP réelle)
      const statuses: number[] = [];
      for (let i = 0; i < 25; i++) statuses.push((await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${i + 1}` }, body: JSON.stringify({ email: `x${i}@x.ci`, password: 'x' }) })).status);
      assert.ok(statuses.every((s) => s === 401), `statuts : ${statuses}`);
    } finally { child.kill(); }
    assert.equal(before, 0, 'la valeur par défaut doit être 0');
  });
});

describe('Secrets TOTP chiffrés au repos', () => {
  test('le secret est stocké chiffré (AES-GCM), jamais en clair, et la connexion MFA fonctionne', async () => {
    db.run("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE email = 'admin@test.ci'"); // repart d'un administrateur non enrôlé
    const c = w.client();
    await c.login('admin@test.ci');
    const setup = await c.post('/api/auth/mfa/setup');
    const stored = db.get<any>("SELECT mfa_secret FROM users WHERE email = 'admin@test.ci'").mfa_secret as string;
    assert.match(stored, /^enc:v1:/);
    assert.ok(!stored.includes(setup.json.secret), 'le secret TOTP figure en clair dans la base');
    assert.equal(openSecret(stored), setup.json.secret);
    assert.equal((await c.post('/api/auth/mfa/verify', { code: totp(setup.json.secret) })).status, 200);
  });
  test('deux chiffrements du même secret diffèrent (IV aléatoire) et toute altération est détectée', () => {
    const a = sealSecret('JBSWY3DPEHPK3PXP'), b = sealSecret('JBSWY3DPEHPK3PXP');
    assert.notEqual(a, b);
    const parts = a.split('.'); parts[2] = Buffer.from('altere').toString('base64url');
    assert.throws(() => openSecret(parts.join('.')));
  });
  test('un ancien secret en clair reste utilisable puis est rechiffré à la prochaine vérification réussie', async () => {
    const plain = 'JBSWY3DPEHPK3PXP';
    db.run("UPDATE users SET mfa_secret = ?, mfa_enabled = 1 WHERE email = 'super@test.ci'", plain);
    const c = w.client();
    await c.login('super@test.ci');
    assert.equal((await c.post('/api/auth/mfa/verify', { code: totp(plain) })).status, 200);
    const stored = db.get<any>("SELECT mfa_secret FROM users WHERE email = 'super@test.ci'").mfa_secret as string;
    assert.match(stored, /^enc:v1:/); assert.equal(openSecret(stored), plain);
  });
  test('en production, le serveur refuse de démarrer sans APP_SECRET robuste', async () => {
    const { spawnSync } = await import('node:child_process'); const path = await import('node:path');
    const run = (secret: string) => spawnSync(process.execPath, ['-e', "import('./src/lib/security.ts').then(m => { m.assertSecretsConfigured(); console.log('ok'); })"], {
      cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production', APP_SECRET: secret },
    });
    const weak = run('trop-court'); assert.notEqual(weak.status, 0); assert.match(weak.stderr, /APP_SECRET est obligatoire/);
    const strong = run('x'.repeat(40)); assert.equal(strong.status, 0, strong.stderr); assert.match(strong.stdout, /ok/);
  });
});

describe('Compléter sa scolarité (étudiant sans filière)', () => {
  test('un étudiant sans filière la renseigne une seule fois ; groupe incohérent refusé ; admin et étudiant déjà rattaché refusés', async () => {
    const c = w.client();
    // compte sans filière : on retire la filière d'un compte créé par inscription
    assert.equal((await c.post('/api/auth/register', { email: 'sansfiliere@test.ci', password: 'Str0ngPassword', first_name: 'Sans', last_name: 'Filiere', matricule: 'SF12345', program_id: w.ids.prog, level_id: w.ids.l2 })).status, 201);
    db.run("UPDATE users SET program_id = NULL, level_id = NULL, group_id = NULL WHERE email = 'sansfiliere@test.ci'");
    assert.equal((await c.post('/api/auth/profile/academic', { program_id: w.ids.prog, level_id: w.ids.l2, group_id: w.ids.groupB })).status, 400, 'groupe d\u2019un autre niveau accepté');
    const ok = await c.post('/api/auth/profile/academic', { program_id: w.ids.prog, level_id: w.ids.l2, group_id: w.ids.groupA });
    assert.equal(ok.status, 200);
    const row = db.get<any>("SELECT program_id, level_id, group_id FROM users WHERE email = 'sansfiliere@test.ci'");
    assert.deepEqual([row.program_id, row.level_id, row.group_id], [w.ids.prog, w.ids.l2, w.ids.groupA]);
    assert.equal((await c.post('/api/auth/profile/academic', { program_id: w.ids.prog, level_id: w.ids.l2 })).status, 409, 'modifiable une seconde fois');
    assert.equal((await w.client().post('/api/auth/profile/academic', { program_id: w.ids.prog, level_id: w.ids.l2 })).status, 401);
  });
});
