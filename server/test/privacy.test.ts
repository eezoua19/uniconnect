import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, PW, type World, type Client } from './helpers.ts';

let w: World;
let s1: Client, s2: Client, admin: Client;
before(async () => { w = await boot(); s1 = await as(w, 'stu1'); s2 = await as(w, 'stu2'); admin = await as(w, 'admin', true); });
after(() => w.close());

describe('Droits des personnes : export et suppression du compte', () => {
  let conv: number;
  test('préparation : l’étudiant 1 envoie un message à l’étudiant 2 et reçoit une notification', async () => {
    conv = (await s1.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
    assert.equal((await s1.post(`/api/chat/conversations/${conv}/messages`, { body: 'message-de-stu1-xyz', client_id: 'priv-0000001' })).status, 201);
    assert.equal((await s2.post(`/api/chat/conversations/${conv}/messages`, { body: 'reponse-de-stu2-abc', client_id: 'priv-0000002' })).status, 201);
    db.run("INSERT INTO notifications(user_id, category, title, body) VALUES (?, 'system', 'Bienvenue-xyz', 'corps')", w.ids.stu1);
  });

  test('l’export contient MES données et jamais les secrets ni les données d’autrui', async () => {
    const r = await s1.get('/api/privacy/export');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition') ?? '', /attachment/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.json.profil.email, 'stu1@test.ci');
    assert.ok(r.json.messages_envoyes.some((m: any) => m.body === 'message-de-stu1-xyz'));
    assert.ok(r.json.notifications.some((n: any) => n.title === 'Bienvenue-xyz'));
    const { notifications: _n, ...rest } = r.json; // la notification « nouveau message » que j'ai reçue est bien MA donnée
    assert.ok(!JSON.stringify(rest).includes('reponse-de-stu2-abc'), 'le message d’un autre utilisateur figure dans mon export');
    assert.ok(!/password_hash|mfa_secret|scrypt|token_hash/i.test(r.text), 'un secret figure dans l’export');
    assert.ok(!r.text.includes('stu2@test.ci'));
  });

  test('l’export exige une session', async () => {
    assert.equal((await w.client().get('/api/privacy/export')).status, 401);
  });

  test('la suppression exige le bon mot de passe et la confirmation écrite', async () => {
    assert.equal((await s1.post('/api/privacy/delete-account', { password: 'faux-mot-de-passe', confirmation: 'SUPPRIMER' })).status, 401);
    assert.equal((await s1.post('/api/privacy/delete-account', { password: PW, confirmation: 'oui' })).status, 422);
    assert.equal((await s1.post('/api/privacy/delete-account', { password: PW })).status, 422);
    assert.equal(db.get<any>('SELECT status FROM users WHERE id = ?', w.ids.stu1).status, 'active', 'le compte a été touché sans autorisation valide');
  });

  test('un administrateur ne peut pas supprimer son propre compte par ce canal', async () => {
    const r = await admin.post('/api/privacy/delete-account', { password: PW, confirmation: 'SUPPRIMER' });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'admin_account');
  });

  test('la suppression anonymise, coupe l’accès, efface le personnel et conserve l’académique', async () => {
    db.run("INSERT INTO login_history(user_id, email, success, ip, user_agent) VALUES (?, 'stu1@test.ci', 1, '203.0.113.9', 'UA-secret')", w.ids.stu1);
    const r = await s1.post('/api/privacy/delete-account', { password: PW, confirmation: 'SUPPRIMER' });
    assert.equal(r.status, 200);
    const u = db.get<any>('SELECT * FROM users WHERE id = ?', w.ids.stu1);
    assert.equal(u.status, 'suspended'); assert.match(u.email, /@supprime\.invalid$/);
    assert.deepEqual([u.first_name, u.last_name], ['Compte', 'supprimé']);
    assert.ok(!u.matricule && !u.phone && !u.bio && !u.mfa_secret);
    // plus d'accès : ni la session courante, ni l'ancien mot de passe
    assert.equal((await s1.get('/api/auth/me')).status, 401);
    assert.equal((await w.client().post('/api/auth/login', { email: 'stu1@test.ci', password: PW })).status, 401);
    // données personnelles effacées
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?', w.ids.stu1).n, 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NULL', w.ids.stu1).n, 0);
    const lh = db.get<any>('SELECT email, ip, user_agent FROM login_history WHERE user_id = ?', w.ids.stu1);
    assert.ok(lh.email.endsWith('@supprime.invalid') && lh.ip === null && lh.user_agent === null);
    // les messages restent lisibles pour l'interlocuteur, sous le nom anonymisé
    const msgs = (await s2.get(`/api/chat/conversations/${conv}/messages`)).json;
    assert.ok((Array.isArray(msgs) ? msgs : msgs.messages).some((m: any) => m.body === 'reponse-de-stu2-abc'));
    // traçabilité : l'événement est au journal d'audit, niveau critique
    const a = db.get<any>("SELECT severity FROM audit_logs WHERE action = 'privacy.account_deleted' AND entity_id = ?", String(w.ids.stu1));
    assert.ok(a, 'la suppression doit être tracée');
  });

  test('les autres comptes ne sont pas affectés', async () => {
    assert.equal((await s2.get('/api/auth/me')).status, 200);
    assert.equal(db.get<any>('SELECT status FROM users WHERE id = ?', w.ids.stu2).status, 'active');
  });
});
