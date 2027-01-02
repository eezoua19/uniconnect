import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World } from './helpers.ts';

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
