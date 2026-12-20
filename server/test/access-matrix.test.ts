import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, as, db, type World, type Client } from './helpers.ts';

/**
 * Matrice d'accès générée depuis docs/API.md (elle-même générée depuis le code des routes) :
 *  - aucune route non publique ne répond sans session (401) ;
 *  - un étudiant n'obtient jamais autre chose que 403 sur une route qui exige une permission qu'il n'a pas.
 * Un oubli de protection sur une NOUVELLE route fait échouer ce test, sans qu'il faille y penser.
 */
interface Row { method: string; path: string; access: string }
const rows: Row[] = fs.readFileSync(path.resolve(import.meta.dirname, '../../docs/API.md'), 'utf8').split('\n')
  .map((l) => l.match(/^\| (GET|POST|PUT|PATCH|DELETE) \| `([^`]+)` \| ([^|]+)\|/))
  .filter((m): m is RegExpMatchArray => !!m).map((m) => ({ method: m[1], path: m[2], access: m[3].trim() }));

let w: World; let anon: Client; let stu: Client; let studentPerms: Set<string>;
before(async () => {
  w = await boot(); anon = w.client(); stu = await as(w, 'stu1');
  studentPerms = new Set(db.all<any>(`SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = ?`, w.ids.stu1).map((r) => r.code));
});
after(() => w.close());

const url = (p: string) => p.replace(/:\w+/g, '1');
const call = (c: Client, r: Row) => c.req(r.method, url(r.path), r.method === 'GET' || r.method === 'DELETE' ? undefined : {});

describe('Matrice d’accès', () => {
  test('la matrice contient bien les routes du projet', () => { assert.ok(rows.length > 250, `${rows.length} routes lues`); });

  test('sans session : toute route non publique répond 401', async () => {
    const bad: string[] = [];
    for (const r of rows.filter((x) => x.access !== 'public' && x.path !== '/api/auth/logout')) {   // se déconnecter sans session est sans effet : réponse 200 voulue
      const res = await call(anon, r);
      if (res.status !== 401) bad.push(`${r.method} ${r.path} → ${res.status}`);
    }
    assert.deepEqual(bad, []);
  });

  test('étudiant : 403 sur toute route qui exige une permission qu’il n’a pas', async () => {
    const bad: string[] = [];
    for (const r of rows) {
      const perms = [...r.access.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      if (!r.access.startsWith('perm') || !perms.length || perms.some((p) => studentPerms.has(p))) continue;
      const res = await call(stu, r);
      if (res.status !== 403) bad.push(`${r.method} ${r.path} (${perms.join(', ')}) → ${res.status}`);
    }
    assert.deepEqual(bad, []);
  });
});

describe('Fuite de données entre étudiants (sonde)', () => {
  test('aucune route de lecture ne révèle l’adresse e-mail, le téléphone ou le hachage d’un autre étudiant', async () => {
    const s3 = await as(w, 'stu3');
    db.run("UPDATE users SET phone = '+22507070707' WHERE id = ?", w.ids.stu1);
    const secrets = ['stu1@test.ci', '+22507070707', 'password_hash', 'mfa_secret', '$scrypt', 'scrypt$'];
    const leaks: string[] = [];
    for (const r of rows.filter((x) => x.method === 'GET' && x.access !== 'public')) {
      const perms = [...r.access.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      if (r.access.startsWith('perm') && !perms.some((p) => studentPerms.has(p))) continue;
      if (r.path.includes('/export') || r.path.includes('/auth/me')) continue;   // données de la personne elle-même
      for (const id of r.path.includes(':') ? [1, 2, w.ids.stu1] : [0]) {
        const p = r.path.replace(/:\w+/g, String(id));
        const res = await s3.req('GET', p);
        for (const s of secrets) if (res.text.includes(s)) leaks.push(`${p} contient « ${s} »`);
      }
    }
    assert.deepEqual([...new Set(leaks)], []);
  });
});
