import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, PW, type World } from './helpers.ts';
import { verifyAuditChain, audit } from '../src/lib/audit.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

describe('Contrôle d’accès côté serveur', () => {
  test('un étudiant ne peut atteindre aucune route d’administration', async () => {
    const s = await as(w, 'stu1');
    for (const u of ['/api/admin/users', '/api/admin/stats', '/api/admin/moderation', '/api/superadmin/rbac', '/api/superadmin/audit', '/api/superadmin/settings', '/api/superadmin/security/alerts']) {
      assert.equal((await s.get(u)).status, 403, u);
    }
    assert.equal((await s.post('/api/admin/users', { email: 'x@y.ci' })).status, 403);
    assert.equal((await s.put(`/api/superadmin/users/${w.ids.stu1}/roles`, { roles: ['superadmin'] })).status, 403);
  });
  test('un enseignant ne peut pas gérer les comptes ni lire l’audit', async () => {
    const t = await as(w, 'teacher');
    assert.equal((await t.get('/api/admin/users')).status, 403);
    assert.equal((await t.get('/api/superadmin/audit')).status, 403);
  });
  test('un administrateur n’a pas automatiquement tous les pouvoirs', async () => {
    const a = await as(w, 'admin', true);
    assert.equal((await a.get('/api/admin/users')).status, 200);
    assert.equal((await a.get('/api/superadmin/rbac')).status, 403, 'rôles réservés au Super Admin');
    assert.equal((await a.get('/api/superadmin/audit')).status, 403);
    assert.equal((await a.get('/api/superadmin/settings')).status, 403);
    assert.equal((await a.put(`/api/superadmin/users/${w.ids.stu1}/roles`, { roles: ['admin'] })).status, 403, 'auto-promotion impossible');
  });
  test('un administrateur ne peut pas suspendre un Super Administrateur', async () => {
    const a = await as(w, 'admin', true);
    const r = await a.post(`/api/admin/users/${w.ids.super}/status`, { status: 'suspended' });
    assert.equal(r.status, 403);
    assert.equal(db.get<any>('SELECT status FROM users WHERE id = ?', w.ids.super).status, 'active');
  });
  test('un administrateur ne peut pas créer un compte administratif sans la permission dédiée', async () => {
    const a = await as(w, 'admin', true);
    db.run("INSERT INTO user_permissions(user_id, permission_id, effect) SELECT ?, id, 'deny' FROM permissions WHERE code = 'users.manage_admins'", w.ids.admin);
    const r = await a.post('/api/admin/users', { email: 'adm2@test.ci', first_name: 'A', last_name: 'B', roles: ['admin'], password: 'Str0ngPassword' });
    assert.ok([403, 428].includes(r.status));
    db.run('DELETE FROM user_permissions WHERE user_id = ?', w.ids.admin);
  });
  test('une permission refusée individuellement retire le droit du rôle', async () => {
    const s = await as(w, 'stu2');
    assert.equal((await s.get('/api/chat/conversations')).status, 200);
    db.run("INSERT INTO user_permissions(user_id, permission_id, effect) SELECT ?, id, 'deny' FROM permissions WHERE code = 'chat.use'", w.ids.stu2);
    assert.equal((await s.get('/api/chat/conversations')).status, 403);
    db.run('DELETE FROM user_permissions WHERE user_id = ?', w.ids.stu2);
  });
});

describe('Opérations sensibles du Super Administrateur', () => {
  test('la promotion exige une réauthentification récente (428) puis réussit', async () => {
    const s = await as(w, 'super', true); // la vérification MFA rafraîchit aussi la réauth ; on l'annule pour tester
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.super);
    const url = `/api/superadmin/users/${w.ids.teacher2}/roles`;
    assert.equal((await s.put(url, { roles: ['teacher', 'officer'] })).status, 428);
    assert.equal((await s.post('/api/auth/reauth', { password: 'mauvais' })).status, 401);
    assert.equal((await s.post('/api/auth/reauth', { password: PW })).status, 200);
    assert.equal((await s.put(url, { roles: ['teacher', 'officer'] })).status, 200);
    assert.deepEqual(db.all<any>('SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code', w.ids.teacher2).map((r) => r.code), ['officer', 'teacher']);
    await s.put(url, { roles: ['teacher'] });
  });
  test('le nombre de Super Administrateurs est plafonné et le dernier ne peut pas être retiré', async () => {
    const s = await as(w, 'super', true);
    await s.post('/api/auth/reauth', { password: PW });
    // MAX_SUPERADMINS = 2 dans l'environnement de test : super + super2 déjà en place
    const r = await s.put(`/api/superadmin/users/${w.ids.teacher}/roles`, { roles: ['superadmin'] });
    assert.equal(r.status, 409);
    assert.equal((await s.put(`/api/superadmin/users/${w.ids.super2}/roles`, { roles: ['admin'] })).status, 200);
    assert.equal((await s.put(`/api/superadmin/users/${w.ids.super}/roles`, { roles: ['admin'] })).status, 409, 'dernier Super Admin');
    await s.put(`/api/superadmin/users/${w.ids.super2}/roles`, { roles: ['superadmin'] });
  });
  test('modifier les permissions d’un rôle est journalisé au niveau critique', async () => {
    const s = await as(w, 'super', true);
    await s.post('/api/auth/reauth', { password: PW });
    const before = db.get<any>("SELECT COUNT(*) AS n FROM audit_logs WHERE severity = 'critical'").n;
    assert.equal((await s.put('/api/superadmin/roles/officer/permissions', { permissions: ['campus.read', 'campus.publish'] })).status, 200);
    assert.ok(db.get<any>("SELECT COUNT(*) AS n FROM audit_logs WHERE severity = 'critical'").n > before);
    assert.equal((await s.put('/api/superadmin/roles/superadmin/permissions', { permissions: [] })).status, 403, 'permissions du Super Admin figées');
  });
});

describe('Journal d’audit', () => {
  test('en ajout seul : UPDATE et DELETE sont refusés par la base', () => {
    audit(null, 'test.event', 'x', 1, { a: 1 });
    assert.throws(() => db.run("UPDATE audit_logs SET action = 'falsifié'"), /ajout seul/);
    assert.throws(() => db.run('DELETE FROM audit_logs'), /ajout seul/);
  });
  test('la chaîne de hachage est vérifiable et détecte une altération hors application', () => {
    assert.equal(verifyAuditChain().ok, true);
    // Un attaquant disposant d'un accès direct à la base contourne les triggers…
    db.run('DROP TRIGGER audit_logs_no_update');
    const target = db.get<any>('SELECT id FROM audit_logs ORDER BY id LIMIT 1');
    db.run("UPDATE audit_logs SET action = 'falsifié' WHERE id = ?", target.id);
    // … mais la chaîne le révèle
    const res = verifyAuditChain();
    assert.equal(res.ok, false);
    assert.equal(res.brokenAt, target.id);
  });
});
