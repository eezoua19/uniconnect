import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, db, type World } from './helpers.ts';
import { syncNewPermissions } from '../src/cli/seed-helpers.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

const has = (role: string, perm: string) => !!db.get<any>(
  'SELECT 1 FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ? AND p.code = ?', role, perm);

describe('Droits ajoutés par une mise à jour', () => {
  test('un droit nouveau est créé et donné aux rôles concernés, sans toucher aux réglages existants', () => {
    // Simule une base en ligne créée avant l'ajout de « mail.broadcast », avec un réglage personnalisé sur « admin »
    db.run("DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE code = 'mail.broadcast')");
    db.run("DELETE FROM permissions WHERE code = 'mail.broadcast'");
    db.run("DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE code = 'admin') AND permission_id = (SELECT id FROM permissions WHERE code = 'games.author')");
    assert.equal(has('admin', 'mail.broadcast'), false);
    assert.deepEqual(syncNewPermissions(), ['mail.broadcast']);
    assert.equal(has('admin', 'mail.broadcast'), true);
    assert.equal(has('superadmin', 'mail.broadcast'), true);
    assert.equal(has('student', 'mail.broadcast'), false);
    assert.equal(has('teacher', 'mail.broadcast'), false);
    assert.equal(has('admin', 'games.author'), false, 'le retrait fait par le super-administrateur est conservé');
    assert.deepEqual(syncNewPermissions(), [], 'sans effet la deuxième fois');
  });
});
