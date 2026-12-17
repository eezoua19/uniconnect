// Copie distante (compatible S3) de la base et des fichiers : signature AWS, envoi, rechargement, restauration.
import './env.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { boot, as, type World } from './helpers.ts';
import { tmpDir } from './env.ts';
import { config } from '../src/config.ts';
import { getDb } from '../src/db.ts';
import {
  signedHeaders, snapshotDb, restoreDbFromCloud, startCloudSync, stopCloudSync, pendingFileOps, getObject, flushCloud,
} from '../src/lib/cloud.ts';

// Faux service S3 en mémoire : vérifie la présence d'une signature SigV4 et le chemin <compartiment>/<clé>
const store = new Map<string, Buffer>();
let s3: http.Server;
let w: World;
const BUCKET = 'uniconnect';

before(async () => {
  s3 = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!/^AWS4-HMAC-SHA256 Credential=TESTKEY\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(String(req.headers.authorization))) {
        res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
        return;
      }
      const [, bucket, ...rest] = (req.url ?? '').split('/');
      const key = rest.map(decodeURIComponent).join('/');
      if (bucket !== BUCKET) { res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>'); return; }
      if (req.method === 'PUT') { store.set(key, Buffer.concat(chunks)); res.writeHead(200).end(); return; }
      if (req.method === 'DELETE') { store.delete(key); res.writeHead(204).end(); return; }
      const v = store.get(key);
      if (!v) { res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>'); return; }
      res.writeHead(200).end(v);
    });
  });
  await new Promise<void>((r) => s3.listen(0, '127.0.0.1', r));
  w = await boot();
  Object.assign(config.cloud, {
    endpoint: `http://127.0.0.1:${(s3.address() as any).port}`, bucket: BUCKET, region: 'auto', accessKeyId: 'TESTKEY', secretAccessKey: 'secret',
  });
});

after(async () => {
  stopCloudSync();
  Object.assign(config.cloud, { endpoint: '', bucket: '', accessKeyId: '', secretAccessKey: '' });
  await w.close();
  s3.close();
});

const waitQueue = async () => { for (let i = 0; i < 100 && pendingFileOps(); i++) await new Promise((r) => setTimeout(r, 20)); };

test('signature AWS SigV4 identique à celle de botocore (SDK AWS officiel pour Python)', () => {
  const saved = { ...config.cloud };
  Object.assign(config.cloud, { region: 'eu-west-3', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' });
  try {
    const date = new Date('2026-12-17T12:00:00Z');
    // Valeurs de référence calculées avec botocore.auth.S3SigV4Auth pour les mêmes requêtes
    const put = signedHeaders('PUT', new URL('https://abc.storage.supabase.co/storage/v1/s3/uniconnect/base/uniconnect.db.gz'), Buffer.from('bonjour'), date);
    assert.match(put.authorization, /Signature=c8610cca7d8649803e2080b74d4d1ddd0e3add96d3983ee63677b4050f59aa7d$/);
    const get = signedHeaders('GET', new URL('https://abc.storage.supabase.co/storage/v1/s3/uniconnect/fichiers/ab12'), Buffer.alloc(0), date);
    assert.match(get.authorization, /Signature=2e4597922670b63a9d8637593d22cf59c627923348d64cccd6888f19c287f469$/);
    assert.equal(put['x-amz-date'], '20261217T120000Z');
  } finally { Object.assign(config.cloud, saved); }
});

test('un fichier téléversé est copié à distance, puis rechargé s\'il disparaît du disque', async () => {
  const stu = await as(w, 'stu1');
  const up = await stu.upload('notes.txt', 'contenu du cours', 'learn');
  assert.equal(up.status, 201);
  await waitQueue();
  const row = (await import('../src/db.ts')).get<any>('SELECT stored_name FROM files WHERE id = ?', up.json.id);
  assert.equal(store.get(`fichiers/${row.stored_name}`)?.toString(), 'contenu du cours');

  fs.rmSync(path.join(config.storageDir, row.stored_name));   // redémarrage d'un hébergeur sans disque permanent
  const dl = await stu.get(`/api/files/${up.json.id}`);
  assert.equal(dl.status, 200);
  assert.equal(dl.text, 'contenu du cours');
});

test('copie de la base : envoyée si elle a changé, restaurable, et ignorée sans changement', async () => {
  startCloudSync(getDb, 3600);
  assert.equal(await snapshotDb(), true);
  assert.ok(store.has('base/uniconnect.db.gz'));
  assert.ok([...store.keys()].some((k) => /^base\/jour-[1-7]\.db\.gz$/.test(k)));
  assert.equal(await snapshotDb(), false, 'aucun changement : pas de nouvel envoi');

  const target = path.join(tmpDir, 'restauree', 'uniconnect.db');
  assert.equal(await restoreDbFromCloud(target), 'restored');
  const probe = new DatabaseSync(target, { readOnly: true });
  try { assert.ok((probe.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'stu1@test.ci'").get() as any).n === 1); } finally { probe.close(); }
  assert.ok(zlib.gunzipSync(store.get('base/uniconnect.db.gz')!).length > 0);
  await flushCloud();
});

test('premier démarrage (aucune copie) et compartiment introuvable', async () => {
  assert.equal(await getObject('base/inexistant.gz'), null);
  const saved = config.cloud.bucket;
  config.cloud.bucket = 'mauvais-nom';
  try {
    // Un compartiment mal nommé ne doit JAMAIS être pris pour un premier démarrage (sinon base vide puis copie écrasée)
    await assert.rejects(() => restoreDbFromCloud(path.join(tmpDir, 'x.db')), /NoSuchBucket/);
  } finally { config.cloud.bucket = saved; }
});
