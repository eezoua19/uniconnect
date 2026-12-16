import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, type World, type Client } from './helpers.ts';

let w: World;
let a: Client, b: Client, c: Client;
let conv: number;
const sockets: Socket[] = [];
before(async () => { w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3'); });
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });

function connect(client: Client): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
}
const once = (s: Socket, ev: string, ms = 3000) => new Promise<any>((res, rej) => { const t = setTimeout(() => rej(new Error(`timeout ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });

describe('UniChat — conversations', () => {
  test('une conversation privée n’est jamais dupliquée (même clé quel que soit l’initiateur)', async () => {
    const r1 = await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 });
    const r2 = await b.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu1 });
    assert.equal(r1.json.id, r2.json.id); conv = r1.json.id;
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM conversations').n, 1);
  });
  test('on ne peut pas s’écrire à soi-même', async () => {
    assert.equal((await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu1 })).status, 400);
  });
  test('un non-membre ne peut ni lire ni écrire dans la conversation', async () => {
    assert.equal((await c.get(`/api/chat/conversations/${conv}/messages`)).status, 404);
    assert.equal((await c.post(`/api/chat/conversations/${conv}/messages`, { body: 'intrus', client_id: 'intrus-0001' })).status, 404);
    assert.equal((await c.post(`/api/chat/conversations/${conv}/read`, { last_id: 1 })).status, 404);
    assert.ok(!(await c.get('/api/chat/conversations')).json.some((x: any) => x.id === conv));
  });
  test('la recherche de messages ne renvoie que les conversations dont on est membre', async () => {
    await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'mot-secret-xyz', client_id: 'search-0001' });
    assert.equal((await b.get('/api/chat/search?q=mot-secret')).json.length, 1);
    assert.equal((await c.get('/api/chat/search?q=mot-secret')).json.length, 0);
  });
});

describe('UniChat — messages', () => {
  test('l’envoi est idempotent grâce au client_id (pas de doublon après une reconnexion)', async () => {
    const body = { body: 'Bonjour', client_id: 'idem-00000001' };
    const m1 = await a.post(`/api/chat/conversations/${conv}/messages`, body);
    const m2 = await a.post(`/api/chat/conversations/${conv}/messages`, body);
    assert.equal(m1.status, 201); assert.equal(m2.status, 200); assert.equal(m2.json.duplicate, true);
    assert.equal(m1.json.id, m2.json.id);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM messages WHERE client_id = 'idem-00000001'").n, 1);
  });
  test('refuse un message vide et un corps trop long', async () => {
    assert.equal((await a.post(`/api/chat/conversations/${conv}/messages`, { body: '  ', client_id: 'vide-0000001' })).status, 400);
    assert.equal((await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'x'.repeat(4001), client_id: 'long-000001' })).status, 422);
  });
  test('le contenu HTML est stocké tel quel (échappé à l’affichage par React) et renvoyé en JSON', async () => {
    const r = await a.post(`/api/chat/conversations/${conv}/messages`, { body: '<img src=x onerror=alert(1)>', client_id: 'xss-0000001' });
    assert.equal(r.status, 201); assert.match(r.headers.get('content-type') ?? '', /application\/json/);
  });
  test('un fichier joint n’est lisible que par les membres de la conversation', async () => {
    const up = await a.upload('plan.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), 'chat');
    assert.equal(up.status, 201);
    const m = await a.post(`/api/chat/conversations/${conv}/messages`, { body: '', file_id: up.json.id, client_id: 'file-0000001' });
    assert.equal(m.status, 201);
    assert.equal((await b.get(`/api/files/${up.json.id}`)).status, 200);
    assert.equal((await c.get(`/api/files/${up.json.id}`)).status, 403);
  });
  test('le blocage interrompt la conversation dans les deux sens', async () => {
    assert.equal((await b.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: true })).status, 200);
    assert.equal((await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'toujours là ?', client_id: 'bloc-0000001' })).status, 403);
    assert.equal((await b.post(`/api/chat/conversations/${conv}/messages`, { body: 'moi aussi', client_id: 'bloc-0000002' })).status, 403);
    await b.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: false });
    assert.equal((await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'rétabli', client_id: 'bloc-0000003' })).status, 201);
  });
  test('seul l’auteur peut supprimer son message', async () => {
    const m = await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'à supprimer', client_id: 'del-00000001' });
    assert.equal((await b.del(`/api/chat/messages/${m.json.id}`)).status, 404);
    assert.equal((await a.del(`/api/chat/messages/${m.json.id}`)).status, 200);
    const list = (await b.get(`/api/chat/conversations/${conv}/messages`)).json.messages;
    assert.equal(list.find((x: any) => x.id === m.json.id).body, null, 'le contenu supprimé ne doit plus être renvoyé');
  });
  test('les accusés de lecture sont enregistrés par membre', async () => {
    const msgs = (await a.get(`/api/chat/conversations/${conv}/messages`)).json.messages;
    const last = msgs[msgs.length - 1].id;
    await b.post(`/api/chat/conversations/${conv}/read`, { last_id: last });
    const reads = (await a.get(`/api/chat/conversations/${conv}/messages`)).json.reads;
    assert.equal(reads.find((r: any) => r.user_id === w.ids.stu2).last_read_id, last);
  });
});

describe('UniChat — temps réel (Socket.IO)', () => {
  test('une connexion sans session valide est refusée', async () => {
    await assert.rejects(() => new Promise((res, rej) => { const s = io(w.base, { transports: ['websocket'], reconnection: false }); sockets.push(s); s.on('connect', () => res(true)); s.on('connect_error', rej); }), /unauthenticated/);
  });
  test('le destinataire reçoit le message en direct, un tiers ne reçoit rien', async () => {
    const [sb, sc] = await Promise.all([connect(b), connect(c)]);
    let leaked = false; sc.on('message', () => { leaked = true; });
    const got = once(sb, 'message');
    await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'en direct', client_id: 'live-0000001' });
    const m = await got;
    assert.equal(m.body, 'en direct'); assert.equal(m.client_id, 'live-0000001');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(leaked, false, 'fuite de message vers un non-membre');
  });
  test('l’indicateur de saisie n’atteint que les membres de la conversation', async () => {
    const sa = await connect(a); const sc = await connect(c);
    let leaked = false; sc.on('typing', () => { leaked = true; });
    const sb = await connect(b);
    const t = once(sa, 'typing');
    sb.emit('typing', { conversationId: conv });
    assert.equal((await t).userId, w.ids.stu2);
    await new Promise((r) => setTimeout(r, 200)); assert.equal(leaked, false);
  });
  test('l’indicateur de saisie est limité à un relais toutes les 2 secondes par conversation', async () => {
    const sa = await connect(a); const sb = await connect(b);
    let n = 0; sa.on('typing', () => { n++; });
    for (let i = 0; i < 10; i++) sb.emit('typing', { conversationId: conv });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(n, 1, 'une rafale de 10 signaux ne donne qu’un seul relais');
  });
  test('une page d’un autre site ne peut pas ouvrir de connexion temps réel avec la session (en-tête Origin vérifié)', async () => {
    await assert.rejects(() => new Promise((res, rej) => {
      const s = io(w.base, { extraHeaders: { cookie: a.cookie, origin: 'https://site-malveillant.example' }, transports: ['websocket'], reconnection: false });
      sockets.push(s); s.on('connect', () => res(true)); s.on('connect_error', rej);
    }));
    const ok = await new Promise<boolean>((res, rej) => {
      const s = io(w.base, { extraHeaders: { cookie: a.cookie, origin: w.base }, transports: ['websocket'], reconnection: false });
      sockets.push(s); s.on('connect', () => res(true)); s.on('connect_error', rej);
    });
    assert.equal(ok, true, 'la même origine reste acceptée');
  });
  test('les notifications sont poussées en temps réel et dédupliquées', async () => {
    const sb = await connect(b);
    const n = once(sb, 'notification');
    // ne reçoit pas de notif « message » si en ligne ; on utilise une annonce officielle
    const r = await (await as(w, 'officer')).post('/api/campus/announcements', { title: 'Annonce temps réel', body: 'Contenu de test suffisamment long.', category: 'annonce' });
    assert.equal(r.status, 201);
    assert.match((await n).title, /Annonce temps réel/);
    // même clé de déduplication → pas de seconde notification
    const count = db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND dedupe_key LIKE 'ann:%'", w.ids.stu2).n;
    assert.equal(count, 1);
  });
});
