import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, PW, type World, type Client } from './helpers.ts';

let w: World;
let stu: Client, admin: Client, teacher: Client;
before(async () => { w = await boot(); stu = await as(w, 'stu1'); admin = await as(w, 'admin', true); teacher = await as(w, 'teacher'); });
after(async () => { await w.close(); });

describe('Connexion par Face ID / empreinte (clés d’accès)', () => {
  test('seul un compte étudiant actif est éligible ; il faut être connecté pour voir la liste', async () => {
    assert.equal((await w.client().get('/api/auth/passkeys')).status, 401);
    assert.equal((await stu.get('/api/auth/passkeys')).json.eligible, true);
    assert.equal((await teacher.get('/api/auth/passkeys')).json.eligible, false);
    assert.equal((await admin.get('/api/auth/passkeys')).json.eligible, false);
  });
  test('l’enregistrement d’un appareil exige la confirmation du mot de passe, puis refuse les rôles non étudiants', async () => {
    // juste après la saisie du mot de passe à la connexion, aucune nouvelle confirmation n'est demandée
    assert.equal((await stu.post('/api/auth/passkeys/register/options')).status, 200);
    // confirmation plus ancienne que 10 minutes : le mot de passe est redemandé
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.stu1);
    assert.equal((await stu.post('/api/auth/passkeys/register/options')).status, 428);
    await teacher.post('/api/auth/reauth', { password: PW });
    assert.equal((await teacher.post('/api/auth/passkeys/register/options')).status, 403);
    await stu.post('/api/auth/reauth', { password: PW });
    const o = await stu.post('/api/auth/passkeys/register/options');
    assert.equal(o.status, 200);
    assert.equal(o.json.options.rp.id, 'localhost');
    assert.equal(o.json.options.authenticatorSelection.userVerification, 'required');
    assert.equal(o.json.options.authenticatorSelection.authenticatorAttachment, 'platform');
  });
  test('une réponse falsifiée ou un défi réutilisé n’enregistre rien', async () => {
    await stu.post('/api/auth/reauth', { password: PW });
    const o = (await stu.post('/api/auth/passkeys/register/options')).json;
    const bad = await stu.post('/api/auth/passkeys/register/verify', { challenge_id: o.challenge_id, response: { id: 'x', rawId: 'x', type: 'public-key', response: {}, clientExtensionResults: {} } });
    assert.equal(bad.status, 400);
    const again = await stu.post('/api/auth/passkeys/register/verify', { challenge_id: o.challenge_id, response: {} });
    assert.equal(again.status, 400);
    assert.equal((await stu.get('/api/auth/passkeys')).json.credentials.length, 0);
  });
  test('connexion biométrique : défi fourni, mais une fausse réponse ne donne aucune session', async () => {
    const anon = w.client();
    const o = await anon.post('/api/auth/passkeys/login/options');
    assert.equal(o.status, 200);
    assert.equal(o.json.options.userVerification, 'required');
    assert.deepEqual(o.json.options.allowCredentials ?? [], []);
    const r = await anon.post('/api/auth/passkeys/login/verify', { challenge_id: o.json.challenge_id, response: { id: 'inconnu', rawId: 'inconnu', type: 'public-key', response: {} } });
    assert.equal(r.status, 401);
    assert.equal(r.json.error.code, 'passkey_failed');
    assert.equal((await anon.get('/api/auth/me')).status, 401);
    assert.equal((await anon.post('/api/auth/passkeys/login/verify', { challenge_id: 'inexistant', response: {} })).status, 401);
  });
  test('retirer un appareil exige aussi la confirmation du mot de passe', async () => {
    const fresh = await as(w, 'stu2');
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.stu2);
    assert.equal((await fresh.del('/api/auth/passkeys/abc')).status, 428);
    await fresh.post('/api/auth/reauth', { password: PW });
    assert.equal((await fresh.del('/api/auth/passkeys/abc')).status, 404);
  });
});
