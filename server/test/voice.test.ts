import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, type World, type Client } from './helpers.ts';

let w: World;
let a: Client, b: Client, c: Client;
let conv: number;
before(async () => {
  w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3');
  conv = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
});
after(async () => { await w.close(); });

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(96, 7)]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftyp'), Buffer.alloc(92, 3)]);

describe('Messagerie — messages vocaux', () => {
  test('un enregistrement WebM ou MP4 est accepté dans la messagerie', async () => {
    const r = await a.upload('vocal-3s.webm', WEBM, 'chat');
    assert.equal(r.status, 201); assert.equal(r.json.mime, 'audio/webm');
    const m = await a.upload('vocal-5s.m4a', M4A, 'chat');
    assert.equal(m.status, 201); assert.equal(m.json.mime, 'audio/mp4');
  });
  test('le son est refusé hors messagerie et si le contenu ne correspond pas au format', async () => {
    assert.equal((await a.upload('vocal-3s.webm', WEBM, 'learn')).status, 400);
    assert.equal((await a.upload('vocal-3s.webm', WEBM, 'support')).status, 400);
    assert.equal((await a.upload('faux.webm', Buffer.alloc(64, 1), 'chat')).status, 400);
    assert.equal((await a.upload('faux.m4a', Buffer.alloc(64, 1), 'chat')).status, 400);
    assert.equal((await a.upload('faux.ogg', Buffer.from('MZ-programme'), 'chat')).status, 400);
  });
  test('le message vocal est livré avec son type, et la réponse le désigne comme vocal', async () => {
    const up = await a.upload('vocal-12s.webm', WEBM, 'chat');
    const m = await a.post(`/api/chat/conversations/${conv}/messages`, { body: '', file_id: up.json.id, client_id: 'voc-00000001' });
    assert.equal(m.status, 201); assert.equal(m.json.file_mime, 'audio/webm'); assert.equal(m.json.file_name, 'vocal-12s.webm');
    const r = await b.post(`/api/chat/conversations/${conv}/messages`, { body: 'bien reçu', reply_to_id: m.json.id, client_id: 'voc-00000002' });
    assert.equal(r.status, 201); assert.equal(r.json.reply_to.voice, true); assert.equal(r.json.reply_to.has_file, true);
    const txt = await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'texte', client_id: 'voc-00000003' });
    const r2 = await b.post(`/api/chat/conversations/${conv}/messages`, { body: 'ok', reply_to_id: txt.json.id, client_id: 'voc-00000004' });
    assert.equal(r2.json.reply_to.voice, false);
  });
  test('lecture partielle : début, fin, plage hors limites, et accès réservé aux membres', async () => {
    const up = await a.upload('vocal-9s.webm', WEBM, 'chat');
    await a.post(`/api/chat/conversations/${conv}/messages`, { body: '', file_id: up.json.id, client_id: 'voc-00000005' });
    const url = `/api/files/${up.json.id}/preview`;
    const full = await b.get(url);
    assert.equal(full.status, 200); assert.equal(full.headers.get('accept-ranges'), 'bytes'); assert.equal(full.headers.get('content-length'), '100');
    const head = await b.req('GET', url, undefined, { range: 'bytes=0-9' });
    assert.equal(head.status, 206); assert.equal(head.headers.get('content-range'), 'bytes 0-9/100'); assert.equal(head.headers.get('content-length'), '10');
    const tail = await b.req('GET', url, undefined, { range: 'bytes=-5' });
    assert.equal(tail.status, 206); assert.equal(tail.headers.get('content-range'), 'bytes 95-99/100');
    const open = await b.req('GET', url, undefined, { range: 'bytes=90-' });
    assert.equal(open.status, 206); assert.equal(open.headers.get('content-range'), 'bytes 90-99/100');
    const beyond = await b.req('GET', url, undefined, { range: 'bytes=500-' });
    assert.equal(beyond.status, 416); assert.equal(beyond.headers.get('content-range'), 'bytes */100');
    assert.equal((await c.req('GET', url, undefined, { range: 'bytes=0-9' })).status, 403);
  });
});
