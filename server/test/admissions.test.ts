import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, PW, type World, type Client } from './helpers.ts';
import { purgeOldPreregistrations } from '../src/modules/admissions.ts';

let w: World;
let anon: Client, s1: Client, officer: Client, admin: Client;
before(async () => {
  w = await boot();
  anon = w.client();
  [s1, officer] = await Promise.all(['stu1', 'officer'].map((k) => as(w, k)));
  admin = await as(w, 'admin', true);
});
after(() => w.close());

const form = (over: Record<string, unknown> = {}) => ({
  first_name: 'Awa', last_name: 'Kouassi', email: 'awa.futur@example.com', phone: '', program_id: w.ids.prog, level_id: w.ids.l2,
  message: 'Je souhaite m’inscrire.', consent: true, ...over,
});
const reauth = async () => assert.equal((await admin.post('/api/auth/reauth', { password: PW })).status, 200);

describe('Pré-inscription des futurs étudiants', () => {
  test('fermée par défaut : rien n’est enregistré tant que l’administration n’a pas ouvert', async () => {
    const info = await anon.get('/api/admissions/info');
    assert.equal(info.status, 200); assert.equal(info.json.open, false); assert.equal(info.json.retention_days, null);
    const r = await anon.post('/api/admissions/apply', form());
    assert.equal(r.status, 403); assert.equal(r.json.error.code, 'admissions_closed');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM preregistrations').n, 0);
  });

  test('réglage réservé au personnel autorisé, avec confirmation du mot de passe', async () => {
    assert.equal((await anon.get('/api/admissions/config')).status, 401);
    assert.equal((await s1.get('/api/admissions/config')).status, 403);
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.admin);
    const need = await admin.put('/api/admissions/config', { open: true, retention_days: 0 });
    assert.equal(need.status, 428);
    await reauth();
    const ok = await admin.put('/api/admissions/config', { open: true, retention_days: 180 });
    assert.equal(ok.status, 200); assert.equal(ok.json.open, true);
    assert.equal((await anon.get('/api/admissions/info')).json.retention_days, 180);
  });

  test('dépôt : consentement obligatoire, filière connue, code non devinable, e-mail de confirmation, responsables prévenus', async () => {
    assert.equal((await anon.post('/api/admissions/apply', form({ consent: false }))).status, 422);
    assert.equal((await anon.post('/api/admissions/apply', form({ program_id: 999999 }))).status, 422);
    const r = await anon.post('/api/admissions/apply', form());
    assert.equal(r.status, 201); assert.match(r.json.code, /^PRE-[A-HJ-NP-Z2-9]{8}$/);
    const mail = db.get<any>('SELECT * FROM mail_outbox WHERE to_email = ? ORDER BY id DESC', 'awa.futur@example.com');
    assert.ok(mail.body.includes(r.json.code));
    const n = db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND link = '/admin/pre-inscriptions'", w.ids.officer);
    assert.ok(n.n >= 1, 'le responsable est prévenu');
  });

  test('un robot (champ piège) reçoit une réponse normale mais rien n’est enregistré', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM preregistrations').n;
    const r = await anon.post('/api/admissions/apply', form({ email: 'bot@example.com', hp_check: 'http://spam' }));
    assert.equal(r.status, 201);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM preregistrations').n, before);
  });

  test('suivi : code + e-mail exigés, même réponse si l’un des deux est faux, note interne jamais montrée', async () => {
    const code = db.get<any>('SELECT code FROM preregistrations WHERE email = ?', 'awa.futur@example.com').code;
    const ok = await anon.post('/api/admissions/status', { code: code.toLowerCase(), email: 'AWA.futur@example.com' });
    assert.equal(ok.status, 200); assert.equal(ok.json.status, 'received'); assert.equal(ok.json.staff_note, undefined);
    assert.equal((await anon.post('/api/admissions/status', { code, email: 'autre@example.com' })).status, 404);
    assert.equal((await anon.post('/api/admissions/status', { code: 'PRE-ZZZZZZZZ', email: 'awa.futur@example.com' })).status, 404);
  });

  test('limite de dossiers ouverts par adresse', async () => {
    for (let i = 0; i < 2; i++) assert.equal((await anon.post('/api/admissions/apply', form())).status, 201);
    assert.equal((await anon.post('/api/admissions/apply', form())).status, 409);
  });

  test('traitement par le personnel : liste filtrée, décision, message visible, étudiant non autorisé', async () => {
    assert.equal((await s1.get('/api/admissions')).status, 403);
    const list = await officer.get('/api/admissions?status=received');
    assert.equal(list.status, 200); assert.ok(list.json.items.length >= 3); assert.equal(list.json.counts.received >= 3, true);
    const item = list.json.items[0];
    const bad = await officer.patch(`/api/admissions/${item.id}`, { status: 'inconnu' });
    assert.equal(bad.status, 422);
    const d = await officer.patch(`/api/admissions/${item.id}`, { status: 'accepted', public_note: 'Présentez-vous à la scolarité.', staff_note: 'Dossier complet' });
    assert.equal(d.status, 200);
    const view = await anon.post('/api/admissions/status', { code: item.code, email: item.email });
    assert.equal(view.json.status, 'accepted'); assert.equal(view.json.public_note, 'Présentez-vous à la scolarité.'); assert.equal(view.json.staff_note, undefined);
    const mail = db.get<any>('SELECT subject FROM mail_outbox WHERE to_email = ? ORDER BY id DESC', item.email);
    assert.match(mail.subject, /Acceptée/);
    const search = await officer.get('/api/admissions?q=kouassi');
    assert.ok(search.json.items.length >= 1);
  });

  test('journal d’audit et suppression (confirmation du mot de passe)', async () => {
    const id = db.get<any>('SELECT id FROM preregistrations ORDER BY id LIMIT 1').id;
    assert.ok(db.get<any>("SELECT 1 AS x FROM audit_logs WHERE action = 'admissions.apply'"));
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.admin);
    assert.equal((await admin.del(`/api/admissions/${id}`)).status, 428);
    await reauth();
    assert.equal((await admin.del(`/api/admissions/${id}`)).status, 200);
    assert.equal((await admin.del(`/api/admissions/${id}`)).status, 404);
  });

  test('purge : seulement les dossiers traités plus vieux que la durée fixée (0 = jamais)', async () => {
    const old = new Date(Date.now() - 400 * 86400_000).toISOString();
    db.run("INSERT INTO preregistrations(code, first_name, last_name, email, status, decided_at, consent_at) VALUES ('PRE-OLDOLDOL','A','B','old@example.com','rejected',?,?)", old, old);
    db.run("INSERT INTO preregistrations(code, first_name, last_name, email, status, consent_at) VALUES ('PRE-OLDOPEN2','A','B','old2@example.com','received',?)", old);
    assert.equal(purgeOldPreregistrations(), 1, 'seul le dossier traité et ancien est supprimé');
    assert.ok(db.get('SELECT 1 FROM preregistrations WHERE code = ?', 'PRE-OLDOPEN2'), 'un dossier non traité reste');
    db.run("UPDATE settings SET value = '0' WHERE key = 'admissions.retention_days'");
    assert.equal(purgeOldPreregistrations(), 0);
  });
});
