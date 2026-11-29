import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, db, PW, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { purgeExpired } from '../src/scheduler.ts';

let w: World;
before(async () => { w = await boot(); Object.assign(config, { requireEmailVerification: true }); });
after(async () => { Object.assign(config, { requireEmailVerification: false }); await w.close(); });

const reg = (email: string, matricule: string, extra: Record<string, unknown> = {}) =>
  w.client().post('/api/auth/register', { email, password: PW, first_name: 'Nia', last_name: 'Doe', matricule, program_id: w.ids.prog, level_id: w.ids.l2, ...extra });
const mailsTo = (email: string) => db.all<any>('SELECT subject, body FROM mail_outbox WHERE to_email = ? ORDER BY id DESC', email);
/** Dernier code à 6 chiffres reçu par e-mail. */
const codeOf = (email: string) => mailsTo(email).map((m) => /\n\s{2,}(\d{6})\n/.exec(m.body)?.[1]).find(Boolean) as string;
const verify = (email: string, code: string) => w.client().post('/api/auth/verify-email', { email, code });
/** Le délai de renvoi (60 s) est un garde-fou réel : les tests le « vieillissent » pour renvoyer sans attendre. */
const ageCodes = () => db.run("UPDATE auth_codes SET created_at = '2000-01-01T00:00:00.000Z'");
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

describe('Confirmation d’adresse e-mail par code à l’inscription', () => {
  test('l’inscription crée un compte EN ATTENTE, sans session, et envoie un code à 6 chiffres dont seul le condensé est conservé', async () => {
    const r = await reg('nouvelle@test.ci', 'V10001');
    assert.equal(r.status, 202); assert.equal(r.json.pending, true); assert.match(r.json.message, /code à 6 chiffres/);
    assert.ok(!r.headers.get('set-cookie'), 'une session a été ouverte avant confirmation');
    assert.equal(db.get<any>("SELECT status FROM users WHERE email = 'nouvelle@test.ci'").status, 'pending');
    const code = codeOf('nouvelle@test.ci');
    assert.match(code, /^\d{6}$/);
    assert.ok(!JSON.stringify(db.all('SELECT * FROM auth_codes')).includes(code), 'le code est stocké en clair');
    const ttl = Date.parse(db.get<any>("SELECT expires_at FROM auth_codes ORDER BY id DESC LIMIT 1").expires_at) - Date.now();
    assert.ok(ttl > 9 * 60_000 && ttl <= 10 * 60_000, 'validité attendue : 10 minutes');
  });

  test('connexion impossible avant confirmation (message explicite seulement avec le bon mot de passe)', async () => {
    const ok = await w.client().post('/api/auth/login', { email: 'nouvelle@test.ci', password: PW });
    assert.equal(ok.status, 403); assert.equal(ok.json.error.code, 'email_not_verified');
    const bad = await w.client().post('/api/auth/login', { email: 'nouvelle@test.ci', password: 'Mauvais-mot-de-passe1' });
    assert.equal(bad.status, 401); assert.equal(bad.json.error.code, 'invalid_credentials');
  });

  test('le bon code active le compte une seule fois ; mauvais, expiré, réutilisé ou mal formé sont refusés', async () => {
    const code = codeOf('nouvelle@test.ci');
    assert.equal((await verify('nouvelle@test.ci', wrong(code))).status, 400);
    assert.equal((await w.client().post('/api/auth/verify-email', { email: 'nouvelle@test.ci', code: '12ab56' })).status, 422, 'format invalide');
    assert.equal((await w.client().post('/api/auth/verify-email', { email: 'nouvelle@test.ci', code: '123' })).status, 422);
    assert.equal((await verify('nouvelle@test.ci', code)).status, 200);
    assert.equal(db.get<any>("SELECT status FROM users WHERE email = 'nouvelle@test.ci'").status, 'active');
    assert.ok(db.get<any>("SELECT email_verified_at FROM users WHERE email = 'nouvelle@test.ci'").email_verified_at);
    assert.equal((await verify('nouvelle@test.ci', code)).status, 400, 'code réutilisable');
    assert.equal((await w.client().post('/api/auth/login', { email: 'nouvelle@test.ci', password: PW })).status, 200);
    await reg('expire@test.ci', 'V10002');
    const c2 = codeOf('expire@test.ci');
    db.run("UPDATE auth_codes SET expires_at = '2000-01-01T00:00:00.000Z'");
    assert.equal((await verify('expire@test.ci', c2)).status, 400, 'code expiré accepté');
  });

  test('5 essais ratés détruisent le code : même le bon code est ensuite refusé', async () => {
    await reg('essais@test.ci', 'V10009');
    const code = codeOf('essais@test.ci');
    for (let i = 0; i < 5; i++) assert.equal((await verify('essais@test.ci', wrong(code))).status, 400);
    assert.equal((await verify('essais@test.ci', code)).status, 400, 'le bon code fonctionne encore après 5 échecs (force brute possible)');
    assert.equal(db.get<any>("SELECT status FROM users WHERE email = 'essais@test.ci'").status, 'pending');
    ageCodes();
    await w.client().post('/api/auth/resend-verification', { email: 'essais@test.ci' });
    assert.equal((await verify('essais@test.ci', codeOf('essais@test.ci'))).status, 200, 'un nouveau code permet de reprendre');
  });

  test('un code ne fonctionne que pour SON compte', async () => {
    await reg('a1@test.ci', 'V10011'); await reg('a2@test.ci', 'V10012');
    const c1 = codeOf('a1@test.ci');
    assert.equal((await verify('a2@test.ci', c1)).status, 400);
    assert.equal(db.get<any>("SELECT status FROM users WHERE email = 'a2@test.ci'").status, 'pending');
  });

  test('anti-énumération : adresse inconnue ou déjà active → même erreur « code incorrect » ; inscription en doublon → même réponse, titulaire prévenu, aucun doublon', async () => {
    const unknown = await verify('personne@test.ci', '123456');
    const known = await verify('nouvelle@test.ci', '123456');   // compte actif : pas de confirmation possible
    assert.equal(unknown.status, 400); assert.deepEqual(unknown.json, known.json);
    const fresh = await reg('autre@test.ci', 'V10003');
    const dupEmail = await reg('nouvelle@test.ci', 'V10004');
    const dupMatricule = await reg('encore@test.ci', 'V10001');
    for (const r of [dupEmail, dupMatricule]) { assert.equal(r.status, fresh.status); assert.deepEqual(r.json, fresh.json); }
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM users WHERE email IN ('encore@test.ci')").n, 0, 'un compte a été créé avec un matricule déjà pris');
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM users WHERE matricule = 'V10004'").n, 0);
    assert.ok(mailsTo('nouvelle@test.ci').some((m) => /Tentative d'inscription/.test(m.subject)), 'le titulaire n’a pas été prévenu');
  });

  test('squat impossible : un compte jamais confirmé est remplacé par l’inscription suivante, et l’ancien code devient inutilisable', async () => {
    await reg('victime@test.ci', 'V20001', { first_name: 'Pirate' });
    const pirateCode = codeOf('victime@test.ci');
    const r = await reg('victime@test.ci', 'V20001', { first_name: 'Victime' });
    assert.equal(r.status, 202);
    assert.equal(db.get<any>("SELECT first_name FROM users WHERE email = 'victime@test.ci'").first_name, 'Victime');
    assert.equal((await verify('victime@test.ci', pirateCode)).status, 400, 'le code du squatteur fonctionne encore');
    assert.equal((await verify('victime@test.ci', codeOf('victime@test.ci'))).status, 200);
  });

  test('renvoi du code : réponse identique que le compte existe ou non ; un envoi par minute ; l’ancien code est invalidé', async () => {
    await reg('renvoi@test.ci', 'V30001');
    const old = codeOf('renvoi@test.ci');
    const before = mailsTo('renvoi@test.ci').length;
    const a = await w.client().post('/api/auth/resend-verification', { email: 'renvoi@test.ci' });   // trop tôt : ignoré en silence
    const b = await w.client().post('/api/auth/resend-verification', { email: 'inconnu@test.ci' });
    assert.equal(a.status, 200); assert.deepEqual(a.json, b.json, 'la réponse ne doit pas révéler le délai ni l’existence du compte');
    assert.equal(mailsTo('renvoi@test.ci').length, before, 'un second envoi dans la minute');
    ageCodes();
    await w.client().post('/api/auth/resend-verification', { email: 'renvoi@test.ci' });
    assert.equal(mailsTo('renvoi@test.ci').length, before + 1);
    assert.equal((await verify('renvoi@test.ci', old)).status, 400, 'l’ancien code reste valable');
    assert.equal((await verify('renvoi@test.ci', codeOf('renvoi@test.ci'))).status, 200);
  });

  test('les comptes jamais confirmés sont supprimés après 3 jours (adresse et matricule libérés)', async () => {
    await reg('oublie@test.ci', 'V40001');
    db.run("UPDATE users SET created_at = '2000-01-01T00:00:00.000Z' WHERE email = 'oublie@test.ci'");
    const r = purgeExpired();
    assert.ok(r.unconfirmedAccounts >= 1);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM users WHERE email = 'oublie@test.ci'").n, 0);
    assert.equal((await reg('oublie@test.ci', 'V40001')).status, 202);
  });
});

describe('Mot de passe oublié par code', () => {
  const ask = (email: string) => w.client().post('/api/auth/forgot', { email });
  const reset = (email: string, code: string, password: string) => w.client().post('/api/auth/reset', { email, code, password });

  test('réponse identique que le compte existe ou non ; code valable 10 minutes, à usage unique ; sessions révoquées', async () => {
    const a = await ask('ghost@test.ci');
    const c = w.client(); await c.login('officer@test.ci');
    const b = await ask('officer@test.ci');
    assert.deepEqual(a.json, b.json);
    assert.equal(mailsTo('ghost@test.ci').length, 0, 'un e-mail a été envoyé à une adresse inconnue');
    const code = codeOf('officer@test.ci'); assert.match(code, /^\d{6}$/);
    assert.ok(/10 minutes/.test(mailsTo('officer@test.ci')[0].body));
    assert.equal((await reset('officer@test.ci', code, 'faible')).status, 422);
    assert.equal((await reset('officer@test.ci', wrong(code), 'NouveauMotDePasse9')).status, 400);
    assert.equal((await reset('officer@test.ci', code, 'NouveauMotDePasse9')).status, 200, 'un mot de passe refusé ou un mauvais essai ne doit pas détruire le code');
    assert.equal((await reset('officer@test.ci', code, 'EncoreUnAutre99')).status, 400, 'code rejouable');
    assert.equal((await c.get('/api/auth/me')).status, 401, 'ancienne session toujours active');
    assert.equal((await w.client().post('/api/auth/login', { email: 'officer@test.ci', password: 'NouveauMotDePasse9' })).status, 200);
  });
  test('5 essais ratés détruisent le code ; expiré refusé ; code d’un autre compte refusé', async () => {
    await ask('stu1@test.ci'); await ask('stu2@test.ci');
    const c1 = codeOf('stu1@test.ci');
    for (let i = 0; i < 5; i++) assert.equal((await reset('stu1@test.ci', wrong(c1), 'NouveauMotDePasse9')).status, 400);
    assert.equal((await reset('stu1@test.ci', c1, 'NouveauMotDePasse9')).status, 400, 'bon code accepté après 5 échecs');
    assert.equal((await reset('stu2@test.ci', c1, 'NouveauMotDePasse9')).status, 400, 'code d’un autre compte accepté');
    const c2 = codeOf('stu2@test.ci');
    db.run("UPDATE auth_codes SET expires_at = '2000-01-01T00:00:00.000Z'");
    assert.equal((await reset('stu2@test.ci', c2, 'NouveauMotDePasse9')).status, 400, 'code expiré accepté');
  });
  test('un code de confirmation d’inscription ne sert pas à réinitialiser un mot de passe (usages séparés)', async () => {
    ageCodes(); await ask('stu3@test.ci');
    const resetCode = codeOf('stu3@test.ci');
    db.run("UPDATE auth_codes SET purpose = 'verify' WHERE user_id = (SELECT id FROM users WHERE email = 'stu3@test.ci')");
    assert.equal((await reset('stu3@test.ci', resetCode, 'NouveauMotDePasse9')).status, 400);
  });
  test('au plus un envoi par minute et par compte', async () => {
    ageCodes(); await ask('stu1@test.ci');
    const n = mailsTo('stu1@test.ci').length;
    await ask('stu1@test.ci'); await ask('stu1@test.ci');
    assert.equal(mailsTo('stu1@test.ci').length, n);
  });
});
