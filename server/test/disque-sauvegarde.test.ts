import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot, as, db, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { mirrorFiles } from '../src/lib/backup.ts';
import { diskLevel, diskWarnMb, checkDisk } from '../src/lib/diskwatch.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

describe('Disque : alerte aux administrateurs et copie des fichiers', () => {
  test('niveaux : ok, avertissement avant le refus des envois, critique quand les envois sont refusés', async () => {
    assert.ok(diskWarnMb() >= config.minFreeDiskMb * 2);
    assert.equal(diskLevel(null), 'unknown');
    assert.equal(diskLevel(diskWarnMb() + 1), 'ok');
    assert.equal(diskLevel(diskWarnMb() - 1), 'warn');
    assert.equal(diskLevel(config.minFreeDiskMb - 1), 'critical');
  });
  test('espace bas : les administrateurs sont prévenus une seule fois par jour, personne d’autre', async () => {
    const count = (uid: number) => db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE '%Espace disque bas%'", uid).n;
    const admin = w.ids.admin, student = w.ids.stu1;
    assert.equal(checkDisk(50_000), 'ok');
    assert.equal(count(admin), 0, 'rien tant que l’espace est confortable');
    assert.equal(checkDisk(900), 'warn');
    assert.equal(checkDisk(900), 'warn');
    assert.equal(count(admin), 1, 'une seule notification par jour');
    assert.equal(count(student), 0, 'un étudiant n’est pas prévenu');
    assert.equal(checkDisk(10), 'critical');
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE '%Disque presque plein%'", admin).n, 1);
  });
  test('le tableau de bord de l’administration indique l’espace libre', async () => {
    const adm = await as(w, 'super', true);
    const r = await adm.get('/api/admin/stats');
    assert.equal(r.status, 200);
    assert.ok(r.json.disk && 'freeMb' in r.json.disk && r.json.disk.warnMb >= r.json.disk.minFreeMb * 2);
  });
  test('l’espace disque est montré aux administrateurs, pas aux autres rôles qui lisent les statistiques', async () => {
    const adm = await as(w, 'admin', true);
    assert.ok((await adm.get('/api/admin/stats')).json.disk, 'l’administrateur reçoit l’alerte, il doit voir la carte');
    const off = await as(w, 'officer');
    const r = await off.get('/api/admin/stats');
    assert.equal(r.status, 200);
    assert.equal(r.json.disk, undefined);
  });
  test('les fichiers envoyés sont copiés hors du disque, sans recopier ni supprimer', () => {
    fs.mkdirSync(config.storageDir, { recursive: true });
    const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-copy-'));
    const prev = config.backupCopyDir;
    (config as any).backupCopyDir = copyDir;
    try {
      const a = path.join(config.storageDir, 'mirror-a.bin'), b = path.join(config.storageDir, 'mirror-b.bin');
      const already = fs.readdirSync(config.storageDir).filter((f) => fs.statSync(path.join(config.storageDir, f)).isFile()).length;
      fs.writeFileSync(a, 'AAA');
      assert.deepEqual(mirrorFiles(), { copied: already + 1, failed: 0 });
      assert.equal(fs.readFileSync(path.join(copyDir, 'files', 'mirror-a.bin'), 'utf8'), 'AAA');
      fs.writeFileSync(b, 'BBB');
      assert.deepEqual(mirrorFiles(), { copied: 1, failed: 0 }, 'seul le nouveau fichier est copié');
      fs.rmSync(a);
      assert.deepEqual(mirrorFiles(), { copied: 0, failed: 0 });
      assert.ok(fs.existsSync(path.join(copyDir, 'files', 'mirror-a.bin')), 'un fichier retiré de l’application reste dans la copie');
      assert.equal(fs.readdirSync(path.join(copyDir, 'files')).some((f) => f.endsWith('.part')), false);
    } finally { (config as any).backupCopyDir = prev; }
  });
});
