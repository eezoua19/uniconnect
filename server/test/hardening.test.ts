import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, as, db, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { purgeOrphanFiles } from '../src/lib/files.ts';
import { socketOriginAllowed } from '../src/realtime.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
// En-têtes RIFF : une vraie image WebP, puis un son WAV renommé en .webp
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(16)]);

describe('Fichiers : signature WebP complète', () => {
  test('une image WebP est acceptée, un son WAV déguisé en .webp est refusé', async () => {
    const s = await as(w, 'stu1');
    assert.equal((await s.upload('photo.webp', WEBP, 'lost')).status, 201);
    const bad = await s.upload('photo.webp', WAV, 'lost');
    assert.equal(bad.status, 400);
  });
});

describe('Fichiers : purge des téléversements abandonnés', () => {
  test('un fichier jamais rattaché depuis plus de 48 h est supprimé (base et disque), un fichier récent ou rattaché est conservé', async () => {
    const s = await as(w, 'stu2');
    const old = (await s.upload('ancien.pdf', PDF, 'support')).json.id;
    const recent = (await s.upload('recent.pdf', PDF, 'support')).json.id;
    const attached = (await s.upload('rattache.pdf', PDF, 'support')).json.id;
    const longAgo = new Date(Date.now() - 72 * 3600_000).toISOString();
    db.run('UPDATE files SET created_at = ? WHERE id IN (?, ?)', longAgo, old, attached);
    db.run('UPDATE files SET scope_id = 1 WHERE id = ?', attached);
    const oldPath = path.join(config.storageDir, db.get<any>('SELECT stored_name FROM files WHERE id = ?', old).stored_name);
    assert.ok(fs.existsSync(oldPath));

    assert.ok(purgeOrphanFiles() >= 1);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM files WHERE id = ?', old).n, 0);
    assert.equal(fs.existsSync(oldPath), false, 'le fichier a quitté le disque');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM files WHERE id IN (?, ?)', recent, attached).n, 2);
  });
});

describe('Temps réel : contrôle de l’origine', () => {
  test('sans en-tête Origin (client hors navigateur) : accepté ; même hôte ou adresse publique : accepté ; autre site : refusé', () => {
    assert.equal(socketOriginAllowed(undefined, 'localhost:4000'), true);
    assert.equal(socketOriginAllowed('http://localhost:4000', 'localhost:4000'), true);
    assert.equal(socketOriginAllowed(new URL(config.publicUrl).origin, 'autre-hote:4000'), true);
    assert.equal(socketOriginAllowed('https://site-malveillant.example', 'localhost:4000'), false);
    assert.equal(socketOriginAllowed('null', 'localhost:4000'), false);
  });
});

describe('Pastille « Démo »', () => {
  test('signalée par /api/site/theme seulement quand le réglage demo.mode est actif', async () => {
    assert.equal((await w.client().get('/api/site/theme')).json.demo, false);
    db.run("INSERT INTO settings(key, value) VALUES ('demo.mode','true') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    assert.equal((await w.client().get('/api/site/theme')).json.demo, true);
    db.run("DELETE FROM settings WHERE key = 'demo.mode'");
  });
});
