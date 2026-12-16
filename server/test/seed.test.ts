// Le jeu de démonstration doit être réexécutable, ne pas détruire les comptes réels, et refuser la production.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const SEED = path.resolve(import.meta.dirname, '../src/cli/seed.ts');
const run = (dbFile: string, extraEnv: Record<string, string> = {}, args: string[] = []) => {
  const dir = path.dirname(dbFile);
  const r = spawnSync(process.execPath, [SEED, ...args], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'development', DATABASE_PATH: dbFile, STORAGE_DIR: path.join(dir, 's'), BACKUP_DIR: path.join(dir, 'b'), ...extraEnv } });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
};

describe('Jeu de démonstration (seed)', () => {
  test('est réexécutable, conserve un compte réel rattaché à l’organisation et le détache sans erreur de clé étrangère', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-seed-')); const file = path.join(dir, 'seed.db');
    const first = run(file);
    assert.equal(first.code, 0, first.out.slice(-400)); assert.match(first.out, /Jeu de démonstration prêt/);

    // Un vrai étudiant s'inscrit via l'interface : il est rattaché à la filière, au niveau et au groupe de démonstration.
    const db = new DatabaseSync(file); db.exec('PRAGMA foreign_keys = ON');
    const org = db.prepare('SELECT p.id AS program_id, l.id AS level_id, g.id AS group_id, p.department_id, g.academic_year_id FROM class_groups g JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id LIMIT 1').get() as any;
    db.prepare("INSERT INTO users(email, password_hash, first_name, last_name, matricule, program_id, level_id, group_id, department_id, academic_year_id) VALUES ('vrai.etudiant@exemple.org', 'x', 'Vrai', 'Etudiant', 'REAL01', ?, ?, ?, ?, ?)").run(org.program_id, org.level_id, org.group_id, org.department_id, org.academic_year_id);
    db.prepare("INSERT INTO user_roles(user_id, role_id) SELECT u.id, r.id FROM users u, roles r WHERE u.email = 'vrai.etudiant@exemple.org' AND r.code = 'student'").run();
    db.close();

    const second = run(file);
    assert.equal(second.code, 0, `le reseed a échoué avec un compte réel présent :\n${second.out.slice(-500)}`);
    assert.match(second.out, /1 compte\(s\) réel\(s\) conservé\(s\)/);

    const after = new DatabaseSync(file, { readOnly: true });
    const real = after.prepare("SELECT program_id, group_id, status FROM users WHERE email = 'vrai.etudiant@exemple.org'").get() as any;
    assert.ok(real, 'le compte réel a été supprimé par le seed'); assert.equal(real.program_id, null, 'le compte devrait être détaché'); assert.equal(real.status, 'active');
    assert.equal((after.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@demo.uniconnect.ci'").get() as any).n, 25, 'les 25 comptes de démonstration (8 personnels + 13 étudiants + 4 comptes L3 SIRT suspendus) doivent être recréés une seule fois');
    assert.equal((after.prepare('PRAGMA foreign_key_check').all() as any[]).length, 0);
    after.close();
  });

  test('refuse de s’exécuter en production (il effacerait le contenu réel)', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uc-seedprod-')), 'p.db');
    const r = run(file, { NODE_ENV: 'production' });
    assert.equal(r.code, 1); assert.match(r.out, /ne doit jamais être lancé en production/);
    assert.equal(fs.existsSync(file), false, 'la base ne doit même pas avoir été créée');
  });
});
