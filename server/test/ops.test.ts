import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { boot, as, db, PW, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { createBackup, restoreBackup } from '../src/lib/backup.ts';
import { flushMail, sentLog } from '../src/lib/mailer.ts';
import { queueMail } from '../src/lib/notify.ts';
import { getDb } from '../src/db.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

describe('E-mails : file d’attente, envoi et reprise sur échec', () => {
  test('sans SMTP configuré, rien n’est envoyé et les messages restent au statut « dev »', async () => {
    queueMail('a@test.ci', 'Sujet dev', 'Corps');
    assert.equal(db.get<any>("SELECT status FROM mail_outbox WHERE subject = 'Sujet dev'").status, 'dev');
    assert.deepEqual(await flushMail(), { sent: 0, failed: 0 });
  });
  test('avec un transport configuré, la file est envoyée une seule fois', async () => {
    (config.smtp as any).url = 'json';
    queueMail('b@test.ci', 'Sujet envoyé', 'Corps du message');
    assert.equal(db.get<any>("SELECT status FROM mail_outbox WHERE subject = 'Sujet envoyé'").status, 'queued');
    assert.equal((await flushMail()).sent, 1);
    assert.equal(db.get<any>("SELECT status FROM mail_outbox WHERE subject = 'Sujet envoyé'").status, 'sent');
    assert.deepEqual(sentLog.map((m) => m.to), ['b@test.ci']);
    assert.equal((await flushMail()).sent, 0, 'renvoi du même message');
  });
  test('un échec d’envoi est retenté puis marqué « failed » après 5 tentatives', async () => {
    (config.smtp as any).url = 'smtp://127.0.0.1:1'; // port fermé : échec garanti
    queueMail('c@test.ci', 'Sujet en échec', 'Corps');
    for (let i = 0; i < 5; i++) await flushMail();
    const row = db.get<any>("SELECT status, attempts, last_error FROM mail_outbox WHERE subject = 'Sujet en échec'");
    assert.equal(row.attempts, 5); assert.equal(row.status, 'failed'); assert.ok(row.last_error);
    assert.equal((await flushMail()).failed, 0, 'plus de nouvelle tentative après abandon');
    (config.smtp as any).url = '';
  });
  test('une réinitialisation de mot de passe produit bien un e-mail dans la file', async () => {
    (config.smtp as any).url = 'json';
    await w.client().post('/api/auth/forgot', { email: 'stu1@test.ci' });
    assert.ok((await flushMail()).sent >= 1);
    assert.ok(sentLog.some((m) => m.to === 'stu1@test.ci' && /mot de passe/i.test(m.subject)));
    (config.smtp as any).url = '';
  });
});

describe('Sauvegarde et restauration', () => {
  test('cycle complet : sauvegarde, perte de données, restauration, intégrité', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM users').n;
    const b = createBackup();
    assert.ok(fs.existsSync(b.file)); assert.match(b.sha256, /^[a-f0-9]{64}$/);
    assert.equal(db.get<any>("SELECT status FROM backups WHERE file_name = ?", path.basename(b.file)).status, 'ok');

    db.run("DELETE FROM users WHERE email LIKE 'stu%@test.ci'"); // sinistre simulé
    assert.ok(db.get<any>('SELECT COUNT(*) AS n FROM users').n < before);

    const r = restoreBackup(b.file);
    assert.equal(r.integrity, 'ok'); assert.ok(fs.existsSync(r.safetyCopy), 'copie de sécurité de l’ancienne base absente');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM users').n, before, 'utilisateurs non restaurés');
    assert.equal((getDb().prepare('PRAGMA foreign_key_check').all() as any[]).length, 0, 'clés étrangères incohérentes après restauration');
  });
  test('le serveur répond normalement après une restauration', async () => {
    // la connexion SQLite a été rouverte : une requête authentifiée doit fonctionner
    const c = w.client(); assert.equal((await c.post('/api/auth/login', { email: 'stu1@test.ci', password: PW })).status, 200);
  });
  test('une sauvegarde altérée est refusée (empreinte SHA-256)', () => {
    const b = createBackup();
    const buf = fs.readFileSync(b.file); buf[buf.length - 1] ^= 0xff; // un octet modifié dans une page de données
    fs.writeFileSync(b.file, buf);
    assert.throws(() => restoreBackup(b.file), /Empreinte SHA-256 différente|corrompue/);
  });
  test('un fichier qui n’est pas une base SQLite est refusé', () => {
    const f = path.join(os.tmpdir(), `faux-${Date.now()}.db`); fs.writeFileSync(f, 'ceci n\'est pas une base de données ………');
    assert.throws(() => restoreBackup(f), /n'est pas une base SQLite/);
    assert.throws(() => restoreBackup(path.join(os.tmpdir(), 'inexistant.db')), /introuvable/);
  });
  test('seul le Super Administrateur déclenche une sauvegarde, avec réauthentification et audit', async () => {
    const stu = await as(w, 'stu1');
    assert.equal((await stu.post('/api/superadmin/backups')).status, 403);
    const s = await as(w, 'super', true);
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.super);
    assert.equal((await s.post('/api/superadmin/backups')).status, 428);
    await s.post('/api/auth/reauth', { password: PW });
    const r = await s.post('/api/superadmin/backups');
    assert.equal(r.status, 201); assert.match(r.json.sha256, /^[a-f0-9]{64}$/);
    assert.ok(db.get<any>("SELECT 1 AS x FROM audit_logs WHERE action = 'superadmin.backup_created'"));
    assert.ok((await s.get('/api/superadmin/backups')).json.length >= 1);
  });
});

describe('Limitation de débit (rate limiting) en conditions réelles', () => {
  // Le limiteur est volontairement désactivé en NODE_ENV=test : on lance donc un vrai serveur en mode développement.
  const startServer = async (extraEnv: Record<string, string> = {}) => {
    const port = await new Promise<number>((res) => { const s = net.createServer(); s.listen(0, () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-rl-'));
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../src/index.ts')], {
      env: { ...process.env, NODE_ENV: 'development', PORT: String(port), DATABASE_PATH: path.join(dir, 'rl.db'), STORAGE_DIR: path.join(dir, 's'), BACKUP_DIR: path.join(dir, 'b'), SMTP_URL: '', ...extraEnv },
      stdio: 'ignore',
    });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* démarrage */ } await new Promise((r) => setTimeout(r, 150)); }
    const login = (email: string) => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'x' }) });
    return { child, base, login };
  };
  test('la 11ᵉ tentative ÉCHOUÉE pour un même e-mail est bloquée (429), mais un autre étudiant sur la même adresse se connecte normalement', async () => {
    const { child, base, login } = await startServer();
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await login('meme.personne@x.ci')).status);
      assert.deepEqual(statuses.slice(0, 10).filter((s) => s !== 401), [], 'les 10 premières tentatives sont traitées normalement');
      assert.ok(statuses.slice(10).every((s) => s === 429), `attendu 429 après 10 échecs, obtenu ${statuses.slice(10)}`);
      assert.equal((await login('autre.personne@x.ci')).status, 401, 'un autre e-mail, même adresse IP : pas bloqué (réponse normale, pas 429)');
      assert.equal((await fetch(`${base}/api/health`)).status, 200, 'les autres routes restent disponibles');
      const limited = await login('meme.personne@x.ci');
      assert.match((await limited.json()).error.message, /Trop de tentatives/);
      assert.ok(limited.headers.get('ratelimit') || limited.headers.get('ratelimit-policy') || limited.headers.get('retry-after'), 'en-têtes de limitation absents');
    } finally { child.kill(); }
  });
  test('filet par adresse : beaucoup d’e-mails différents depuis un même poste finissent bloqués (plafond réglable)', async () => {
    const { child, login } = await startServer({ LOGIN_IP_LIMIT: '25' });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 28; i++) statuses.push((await login(`inconnu${i}@x.ci`)).status);
      assert.deepEqual(statuses.slice(0, 25).filter((s) => s !== 401), []);
      assert.ok(statuses.slice(25).every((s) => s === 429), `attendu 429 après 25 échecs, obtenu ${statuses.slice(25)}`);
    } finally { child.kill(); }
  });
});

describe('Compression et conservation des données', () => {
  test('les réponses volumineuses sont compressées quand le client l’accepte', async () => {
    const stu = await as(w, 'stu1');
    for (let i = 0; i < 60; i++) db.run("INSERT INTO notifications(user_id, category, title, body, dedupe_key) VALUES (?, 'learn', ?, ?, ?)", w.ids.stu1, `Notification numéro ${i}`, 'Corps de notification suffisamment long pour dépasser le seuil de compression. '.repeat(3), `gz-${i}`);
    const r = await fetch(`${w.base}/api/notifications?limit=50`, { headers: { cookie: stu.cookie, 'accept-encoding': 'gzip' } });
    assert.equal(r.headers.get('content-encoding'), 'gzip'); assert.equal((await r.json()).notifications.length, 50);
  });
  test('la purge supprime les données techniques périmées et conserve le reste, audit compris', async () => {
    const { purgeExpired } = await import('../src/scheduler.ts');
    const old = new Date(Date.now() - 400 * 86400_000).toISOString(), recent = new Date(Date.now() - 2 * 86400_000).toISOString(), future = new Date(Date.now() + 86400_000).toISOString();
    const u = w.ids.stu2;
    db.run('INSERT INTO sessions(id, user_id, expires_at, revoked_at) VALUES (?,?,?,?)', 'old-expired', u, old, null);
    db.run('INSERT INTO sessions(id, user_id, expires_at, revoked_at) VALUES (?,?,?,?)', 'old-revoked', u, future, old);
    db.run('INSERT INTO sessions(id, user_id, expires_at, revoked_at) VALUES (?,?,?,?)', 'recent-expired', u, recent, null);
    db.run('INSERT INTO sessions(id, user_id, expires_at, revoked_at) VALUES (?,?,?,?)', 'active', u, future, null);
    db.run("INSERT INTO login_history(user_id, email, success, created_at) VALUES (?, 'old@x.ci', 1, ?)", u, old);
    db.run("INSERT INTO login_history(user_id, email, success, created_at) VALUES (?, 'new@x.ci', 1, ?)", u, recent);
    db.run("INSERT INTO mail_outbox(to_email, subject, body, status, created_at) VALUES ('a@x.ci', 'vieux envoyé', 'x', 'sent', ?)", old);
    db.run("INSERT INTO mail_outbox(to_email, subject, body, status, created_at) VALUES ('a@x.ci', 'vieux en attente', 'x', 'queued', ?)", old);
    db.run("INSERT INTO notifications(user_id, category, title, read_at, dedupe_key) VALUES (?, 'learn', 'lue il y a longtemps', ?, 'purge-1')", u, old);
    db.run("INSERT INTO notifications(user_id, category, title, read_at, dedupe_key) VALUES (?, 'learn', 'non lue ancienne', NULL, 'purge-2')", u);
    const auditBefore = db.get<any>('SELECT COUNT(*) AS n FROM audit_logs').n;
    const r = purgeExpired();
    assert.ok(r.sessions >= 2 && r.loginHistory >= 1 && r.mail >= 1 && r.notifications >= 1, JSON.stringify(r));
    const ids = db.all<any>("SELECT id FROM sessions WHERE id IN ('old-expired','old-revoked','recent-expired','active')").map((x) => x.id).sort();
    assert.deepEqual(ids, ['active', 'recent-expired'], 'seules les sessions anciennes et périmées doivent disparaître');
    assert.ok(db.get<any>("SELECT 1 AS x FROM login_history WHERE email = 'new@x.ci'")); assert.equal(db.get<any>("SELECT 1 AS x FROM login_history WHERE email = 'old@x.ci'"), undefined);
    assert.ok(db.get<any>("SELECT 1 AS x FROM mail_outbox WHERE subject = 'vieux en attente'"), 'un e-mail encore en attente ne doit jamais être purgé');
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE dedupe_key = 'purge-2'"), 'une notification non lue ne doit jamais être purgée');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM audit_logs').n, auditBefore, 'le journal d’audit ne doit jamais être purgé');
  });
});
