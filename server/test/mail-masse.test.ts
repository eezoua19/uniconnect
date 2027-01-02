import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { flushMail, sentLog } from '../src/lib/mailer.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

const queued = (subject: string) => db.all<any>('SELECT to_email, subject, body FROM mail_outbox WHERE subject = ?', subject);

describe('Administration : envoi d’un e-mail à tous les utilisateurs', () => {
  test('réservé aux administrateurs : un étudiant et un enseignant sont refusés', async () => {
    for (const k of ['stu1', 'teacher']) {
      const c = await as(w, k);
      assert.equal((await c.get('/api/admin/mail-audience?audience=all')).status, 403);
      assert.equal((await c.post('/api/admin/mail-broadcast', { audience: 'all', subject: 'Test interdit', body: 'Bonjour à tous' })).status, 403);
    }
  });

  test('le nombre de destinataires correspond aux comptes actifs, sans doublon', async () => {
    const adm = await as(w, 'admin', true);
    const all = await adm.get('/api/admin/mail-audience?audience=all');
    assert.equal(all.status, 200);
    assert.equal(all.json.count, db.get<any>("SELECT COUNT(DISTINCT lower(email)) AS n FROM users WHERE status = 'active'").n);
    const students = await adm.get('/api/admin/mail-audience?audience=students');
    assert.ok(students.json.count > 0 && students.json.count < all.json.count);
    assert.equal((await adm.get('/api/admin/mail-audience?audience=me')).json.count, 1);
    assert.equal((await adm.get('/api/admin/mail-audience?audience=inconnu')).status, 400);
  });

  test('un compte suspendu ne reçoit rien', async () => {
    const adm = await as(w, 'admin', true);
    const before = (await adm.get('/api/admin/mail-audience?audience=all')).json.count;
    db.run("UPDATE users SET status = 'suspended' WHERE id = ?", w.ids.stu1);
    const after = (await adm.get('/api/admin/mail-audience?audience=all')).json.count;
    db.run("UPDATE users SET status = 'active' WHERE id = ?", w.ids.stu1);
    assert.equal(after, before - 1);
  });

  test('l’envoi met un message par destinataire dans la file, trace l’action, et refuse un objet sur plusieurs lignes', async () => {
    const adm = await as(w, 'admin', true);
    const n = (await adm.get('/api/admin/mail-audience?audience=all')).json.count;
    const r = await adm.post('/api/admin/mail-broadcast', { audience: 'all', subject: 'Rentrée 2027', body: 'La rentrée aura lieu lundi.', expected: n });
    assert.equal(r.status, 201);
    assert.equal(r.json.queued, n);
    const rows = queued('Rentrée 2027');
    assert.equal(rows.length, n);
    assert.equal(new Set(rows.map((m) => m.to_email)).size, n, 'une seule fois par adresse');
    assert.match(rows[0].body, /La rentrée aura lieu lundi\./);
    assert.match(rows[0].body, /administration UniConnect/);
    assert.ok(db.get<any>("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'admin.mail_broadcast'").n >= 1);
    const bad = await adm.post('/api/admin/mail-broadcast', { audience: 'all', subject: "Objet\r\nBcc: x@y.z", body: 'Bonjour à tous' });
    assert.equal(bad.status, 422);
  });

  test('si le nombre de destinataires a changé depuis l’écran de confirmation, rien n’est envoyé', async () => {
    const adm = await as(w, 'admin', true);
    const n = (await adm.get('/api/admin/mail-audience?audience=all')).json.count;
    const r = await adm.post('/api/admin/mail-broadcast', { audience: 'all', subject: 'Garde-fou', body: 'Bonjour à tous', expected: n + 3 });
    assert.equal(r.status, 409);
    assert.equal(queued('Garde-fou').length, 0);
  });

  test('l’essai « moi seulement » n’écrit qu’à l’administrateur, avec la mention d’essai', async () => {
    const adm = await as(w, 'admin', true);
    const r = await adm.post('/api/admin/mail-broadcast', { audience: 'me', subject: 'Vérification', body: 'Ceci est un essai.' });
    assert.equal(r.status, 201);
    assert.equal(r.json.queued, 1);
    const rows = queued('[Essai] Vérification');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].to_email, 'admin@test.ci');
  });
});

describe('Administration : preuve que les e-mails en masse sont partis', () => {
  test('sans service d’envoi, le journal montre honnêtement que rien n’est parti (statut « dev »)', async () => {
    const adm = await as(w, 'admin', true);
    const n = (await adm.get('/api/admin/mail-audience?audience=students')).json.count;
    const r = await adm.post('/api/admin/mail-broadcast', { audience: 'students', subject: 'Sans service', body: 'Bonjour les étudiants', expected: n });
    assert.equal(r.status, 201);
    const j = await adm.get('/api/admin/mail-broadcasts');
    assert.equal(j.status, 200);
    assert.equal(j.json.configured, false);
    const b = j.json.broadcasts.find((x: any) => x.id === r.json.id);
    assert.equal(b.recipients, n); assert.equal(b.dev, n); assert.equal(b.sent, 0);
  });

  test('avec un service d’envoi, chaque message passe à « sent » avec une référence du service, visible message par message', async () => {
    const saved = config.smtp.url; config.smtp.url = 'json';
    try {
      const adm = await as(w, 'admin', true);
      const n = (await adm.get('/api/admin/mail-audience?audience=teachers')).json.count;
      const r = await adm.post('/api/admin/mail-broadcast', { audience: 'teachers', subject: 'Réunion des enseignants', body: 'Réunion jeudi à 10 h.', expected: n });
      assert.equal(r.status, 201);
      for (let i = 0; i < 10 && db.get<any>("SELECT COUNT(*) AS c FROM mail_outbox WHERE broadcast_id = ? AND status != 'sent'", r.json.id).c; i++) await flushMail(50);
      const b = (await adm.get('/api/admin/mail-broadcasts')).json.broadcasts.find((x: any) => x.id === r.json.id);
      assert.equal(b.sent, n); assert.equal(b.failed, 0); assert.equal(b.queued, 0);
      const d = await adm.get(`/api/admin/mail-broadcasts/${r.json.id}/messages`);
      assert.equal(d.json.messages.length, n);
      assert.ok(d.json.messages.every((m: any) => m.status === 'sent' && m.sent_at && m.provider_id), 'date d’envoi et référence du service pour chaque message');
      assert.equal(sentLog.filter((m) => m.subject === 'Réunion des enseignants').length, n);
    } finally { config.smtp.url = saved; }
  });

  test('les messages échoués peuvent être remis en file ; un étudiant n’a pas accès au journal', async () => {
    const adm = await as(w, 'admin', true);
    const r = await adm.post('/api/admin/mail-broadcast', { audience: 'me', subject: 'Echec simulé', body: 'Bonjour, test' });
    db.run("UPDATE mail_outbox SET status = 'failed', attempts = 5, last_error = 'Brevo 402 : limite' WHERE broadcast_id = ?", r.json.id);
    const before = (await adm.get('/api/admin/mail-broadcasts')).json.broadcasts.find((x: any) => x.id === r.json.id);
    assert.equal(before.failed, 1); assert.match(before.last_error, /limite/);
    const retry = await adm.post(`/api/admin/mail-broadcasts/${r.json.id}/retry`, {});
    assert.equal(retry.status, 200); assert.equal(retry.json.requeued, 1);
    assert.equal(db.get<any>('SELECT status, attempts FROM mail_outbox WHERE broadcast_id = ?', r.json.id).attempts, 0);
    const stu = await as(w, 'stu1');
    assert.equal((await stu.get('/api/admin/mail-broadcasts')).status, 403);
    assert.equal((await stu.get(`/api/admin/mail-broadcasts/${r.json.id}/messages`)).status, 403);
  });
});
