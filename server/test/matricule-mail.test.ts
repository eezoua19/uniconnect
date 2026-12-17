import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { boot, db, PW, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { flushMail, parseFrom, mailEnabled } from '../src/lib/mailer.ts';
import { queueMail } from '../src/lib/notify.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

const reg = (email: string, extra: Record<string, unknown> = {}) =>
  w.client().post('/api/auth/register', { email, password: PW, first_name: 'Awa', last_name: 'Koné', program_id: w.ids.prog, level_id: w.ids.l2, ...extra });

describe('Matricule facultatif à l’inscription', () => {
  test('inscription sans matricule (absent ou vide) : le compte est créé, matricule NULL', async () => {
    assert.equal((await reg('sansmat1@test.ci')).status, 201);
    assert.equal((await reg('sansmat2@test.ci', { matricule: '   ' })).status, 201);
    assert.equal(db.get<any>("SELECT matricule FROM users WHERE email = 'sansmat1@test.ci'").matricule, null);
    assert.equal(db.get<any>("SELECT matricule FROM users WHERE email = 'sansmat2@test.ci'").matricule, null);
  });
  test('un matricule fourni reste vérifié (format, unicité) et enregistré en majuscules', async () => {
    assert.equal((await reg('badmat@test.ci', { matricule: 'a b' })).status, 422);
    assert.equal((await reg('avecmat@test.ci', { matricule: 'uja2026x' })).status, 201);
    assert.equal(db.get<any>("SELECT matricule FROM users WHERE email = 'avecmat@test.ci'").matricule, 'UJA2026X');
    assert.equal((await reg('doublon@test.ci', { matricule: 'UJA2026X' })).status, 409);
  });
  test('ajout plus tard dans Profil : une seule fois, format et unicité contrôlés', async () => {
    const c = w.client(); await c.login('sansmat1@test.ci');
    assert.equal((await c.post('/api/auth/profile/matricule', { matricule: '!!' })).status, 422);
    assert.equal((await c.post('/api/auth/profile/matricule', { matricule: 'UJA2026X' })).status, 409, 'matricule d’un autre compte accepté');
    const r = await c.post('/api/auth/profile/matricule', { matricule: 'uja2026y' });
    assert.equal(r.status, 200); assert.equal(r.json.user.matricule, 'UJA2026Y');
    assert.equal((await c.post('/api/auth/profile/matricule', { matricule: 'AUTRE01' })).status, 409, 'modification après coup permise');
    assert.equal(db.get<any>("SELECT matricule FROM users WHERE email = 'sansmat1@test.ci'").matricule, 'UJA2026Y');
  });
  test('réservé aux étudiants', async () => {
    const c = w.client(); await c.login('teacher@test.ci');
    assert.equal((await c.post('/api/auth/profile/matricule', { matricule: 'PROF001' })).status, 403);
  });
});

describe('Envoi par l’API HTTP de Brevo', () => {
  let srv: Server; const got: any[] = []; let fail = false;
  before(async () => {
    srv = createServer((req, res) => {
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
        got.push({ url: req.url, key: req.headers['api-key'], body: JSON.parse(body) });
        if (fail) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"code":"unauthorized","message":"Key not found"}'); return; }
        res.writeHead(201, { 'content-type': 'application/json' }); res.end('{"messageId":"<x@brevo>"}');
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    Object.assign(config.brevo, { apiKey: 'cle-test', baseUrl: `http://127.0.0.1:${(srv.address() as any).port}` });
    process.env.MAIL_FROM = 'UniConnect <uniconnect.test@gmail.com>';
  });
  after(() => { Object.assign(config.brevo, { apiKey: '', baseUrl: 'https://api.brevo.com' }); delete process.env.MAIL_FROM; srv.close(); });

  test('lecture de l’expéditeur MAIL_FROM', () => {
    assert.deepEqual(parseFrom('UniConnect <a@b.ci>'), { name: 'UniConnect', email: 'a@b.ci' });
    assert.deepEqual(parseFrom('"Uni Connect" <a@b.ci>'), { name: 'Uni Connect', email: 'a@b.ci' });
    assert.deepEqual(parseFrom('a@b.ci'), { email: 'a@b.ci' });
  });
  test('la clé Brevo suffit : le message part avec la clé, l’expéditeur et le texte', async () => {
    assert.ok(mailEnabled());
    queueMail('dest@test.ci', 'Votre code : 123456', 'Corps\n\n    123456\n');
    assert.equal((await flushMail()).sent, 1);
    const m = got.at(-1);
    assert.equal(m.url, '/v3/smtp/email'); assert.equal(m.key, 'cle-test');
    assert.deepEqual(m.body.sender, { name: 'UniConnect', email: 'uniconnect.test@gmail.com' });
    assert.deepEqual(m.body.to, [{ email: 'dest@test.ci' }]);
    assert.equal(m.body.subject, 'Votre code : 123456'); assert.match(m.body.textContent, /123456/);
    assert.equal(db.get<any>("SELECT status FROM mail_outbox WHERE to_email = 'dest@test.ci'").status, 'sent');
  });
  test('un refus de Brevo est retenté et l’erreur est lisible par l’administration', async () => {
    fail = true;
    queueMail('refus@test.ci', 'Sujet refusé', 'Corps');
    assert.equal((await flushMail()).failed, 1);
    const row = db.get<any>("SELECT status, attempts, last_error FROM mail_outbox WHERE to_email = 'refus@test.ci'");
    assert.equal(row.status, 'queued'); assert.equal(row.attempts, 1); assert.match(row.last_error, /Brevo 401 : Key not found/);
    fail = false;
    assert.equal((await flushMail()).sent, 1);
  });
});

describe('Ouverture des inscriptions en production', () => {
  test('confirmation exigée sans vrai envoi d’e-mails → inscriptions fermées ; ouvertes dès qu’une clé Brevo est là', async () => {
    const saved = { isProd: config.isProd, requireEmailVerification: config.requireEmailVerification, url: config.smtp.url };
    Object.assign(config, { isProd: true, requireEmailVerification: true }); config.smtp.url = 'json';
    try {
      assert.equal((await w.client().get('/api/auth/public-refs')).json.open, false);
      const r = await reg('ferme@test.ci');
      assert.equal(r.status, 403); assert.equal(r.json.error.code, 'registration_closed');
      config.brevo.apiKey = 'cle';
      assert.equal((await w.client().get('/api/auth/public-refs')).json.open, true);
    } finally { Object.assign(config, { isProd: saved.isProd, requireEmailVerification: saved.requireEmailVerification }); config.smtp.url = saved.url; config.brevo.apiKey = ''; }
  });
});
