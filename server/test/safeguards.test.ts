import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { boot, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { createBackup } from '../src/lib/backup.ts';
import { assertSafeEnvironment } from '../src/lib/security.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

describe('Garde-fous de configuration', () => {
  test('NODE_ENV=test est refusé sur une adresse publique, accepté en local', () => {
    const [env, url] = [config.env, config.publicUrl];
    try {
      (config as any).env = 'test';
      (config as any).publicUrl = 'https://uniconnect.exemple.ci';
      assert.throws(() => assertSafeEnvironment(), /désactive les protections/);
      (config as any).publicUrl = 'http://localhost:4000';
      assert.doesNotThrow(() => assertSafeEnvironment());
      (config as any).env = 'production';
      (config as any).publicUrl = 'https://uniconnect.exemple.ci';
      assert.doesNotThrow(() => assertSafeEnvironment());
    } finally { (config as any).env = env; (config as any).publicUrl = url; }
  });
});

describe('Sauvegarde : seconde copie hors du dossier principal', () => {
  test('la copie existe, est identique à l’originale (même empreinte) et le dossier est créé', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-copy-'));
    const target = path.join(dir, 'autre-disque');
    const prev = config.backupCopyDir;
    try {
      (config as any).backupCopyDir = target;
      const b = createBackup();
      assert.ok(b.copied, 'copie annoncée');
      const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      assert.equal(sha(b.copied!), sha(b.file));
      assert.equal(path.dirname(b.copied!), target);
    } finally { (config as any).backupCopyDir = prev; fs.rmSync(dir, { recursive: true, force: true }); }
  });
  test('destination inutilisable : la sauvegarde locale réussit quand même et l’échec est enregistré', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-copy-'));
    const blocker = path.join(dir, 'fichier');
    fs.writeFileSync(blocker, 'x');   // un fichier à la place du dossier : mkdir échoue
    const prev = config.backupCopyDir;
    try {
      (config as any).backupCopyDir = path.join(blocker, 'sous-dossier');
      const b = createBackup();
      assert.equal(b.copied, null);
      assert.ok(fs.existsSync(b.file), 'sauvegarde locale conservée');
    } finally { (config as any).backupCopyDir = prev; fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
