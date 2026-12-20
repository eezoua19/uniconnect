import './env.ts';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { resetCalls } from '../src/lib/calls.ts';
import { resetGroupCalls } from '../src/lib/groupCalls.ts';

let w: World;
let a: Client, b: Client, c: Client;
let group: number, direct: number;
const sockets: Socket[] = [];
before(async () => {
  w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3');
  group = (await a.post('/api/chat/conversations', { kind: 'group', title: 'Groupe', member_ids: [w.ids.stu2] })).json.id;
  direct = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu3 })).json.id;
});
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });
beforeEach(() => { resetGroupCalls(); resetCalls(); });

function connect(client: Client): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
    sockets.push(s); s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
}
const once = (s: Socket, ev: string, ms = 2500) => new Promise<any>((res, rej) => { const t = setTimeout(() => rej(new Error(`délai dépassé : ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });
const call = (s: Socket, ev: string, p: any) => new Promise<any>((res) => s.emit(ev, p, res));
const quiet = async (s: Socket, ev: string, ms = 300) => { let got = false; const f = () => { got = true; }; s.on(ev, f); await new Promise((r) => setTimeout(r, ms)); s.off(ev, f); return !got; };

describe('Appels de groupe', () => {
  test('lancer, sonner, rejoindre, échanger, partir ; trace dans la conversation', async () => {
    const sa = await connect(a), sb = await connect(b), sc = await connect(c);
    const ring = once(sb, 'gcall:ring');
    const r = await call(sa, 'gcall:join', { conversationId: group, video: false });
    assert.equal(r.ok, true); assert.deepEqual(r.peers, []);
    assert.equal((await ring).title, 'Groupe');
    assert.equal((await new Promise<any>((res) => sb.emit('gcall:list', res))).length, 1);
    assert.equal((await new Promise<any>((res) => sc.emit('gcall:list', res))).length, 0);
    assert.ok((await call(sc, 'gcall:join', { conversationId: group })).error);          // pas membre
    const j = await call(sb, 'gcall:join', { conversationId: group });
    assert.deepEqual(j.peers.map((p: any) => p.id), [w.ids.stu1]);
    const got = once(sa, 'gcall:signal');
    sb.emit('gcall:signal', { conversationId: group, to: w.ids.stu1, data: { x: 1 } });
    assert.deepEqual((({ from, data }) => ({ from, data }))(await got), { from: w.ids.stu2, data: { x: 1 } });
    const still = quiet(sa, 'gcall:signal');
    sc.emit('gcall:signal', { conversationId: group, to: w.ids.stu1, data: { x: 2 } });   // intrus
    assert.equal(await still, true);
    const left = once(sa, 'gcall:left');
    sb.emit('gcall:leave', { conversationId: group });
    assert.equal((await left).userId, w.ids.stu2);
    const msg = once(sb, 'message');
    sa.emit('gcall:leave', { conversationId: group });
    assert.match((await msg).body, /^Appel vocal de groupe · \d+ s · 2 participants$/);
  });

  test('une seule ligne à la fois : pas d’appel à deux pendant un appel de groupe, ni l’inverse', async () => {
    const sa = await connect(a), sc = await connect(c);
    await call(sa, 'gcall:join', { conversationId: group });
    assert.match((await call(sc, 'call:invite', { conversationId: direct })).error, /déjà en appel/);
    assert.match((await call(sa, 'call:invite', { conversationId: direct })).error, /déjà en appel/);
    sa.emit('gcall:leave', { conversationId: group });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await call(sc, 'call:invite', { conversationId: direct })).ok, true);
    assert.match((await call(sa, 'gcall:join', { conversationId: group })).error, /déjà en appel/);
  });

  test('coupure, second appareil et retrait du groupe font quitter l’appel', async () => {
    const sa = await connect(a), sb = await connect(b);
    await call(sa, 'gcall:join', { conversationId: group }); await call(sb, 'gcall:join', { conversationId: group });
    const kicked = once(sb, 'gcall:kicked');
    const sb2 = await connect(b);
    assert.equal((await call(sb2, 'gcall:join', { conversationId: group })).ok, true);
    assert.equal((await kicked).taken, true);
    sb.emit('gcall:leave', { conversationId: group });                      // l'ancien appareil ne raccroche pas le nouveau
    assert.equal(await quiet(sa, 'gcall:left'), true);
    const left = once(sa, 'gcall:left'); sb2.close(); await left;
    await call(sb, 'gcall:join', { conversationId: group });
    const out = once(sb, 'gcall:kicked');
    await a.del(`/api/chat/conversations/${group}/members/${w.ids.stu2}`);
    await out;
    assert.ok((await call(sb, 'gcall:join', { conversationId: group })).error);
    await a.post(`/api/chat/conversations/${group}/members`, { user_ids: [w.ids.stu2] });
  });

  test('complet à six ; pas d’appel de groupe dans une conversation privée', async () => {
    const sa = await connect(a);
    assert.ok((await call(sa, 'gcall:join', { conversationId: direct })).error);
    const ids = db.all<any>("SELECT id FROM users WHERE status = 'active' AND id != ?", w.ids.stu1).map((u) => u.id);
    const clients: Socket[] = [];
    for (const key of Object.keys(w.ids)) { if (clients.length >= 7) break; try { clients.push(await connect(await as(w, key))); } catch { /* rôle sensible : double authentification */ } }
    const big = (await a.post('/api/chat/conversations', { kind: 'group', title: 'Grand', member_ids: ids })).json.id;
    const results: any[] = [];
    for (const cl of clients) results.push(await call(cl, 'gcall:join', { conversationId: big }));
    const ok = results.filter((r) => r.ok).length;
    assert.ok(clients.length >= 7, `${clients.length} comptes de test`);
    assert.equal(ok, 6); assert.match(results.at(-1).error, /complet/);
  });
});

describe('Sous-titres en direct', () => {
  test('le texte transcrit est relayé aux autres participants seulement, jamais à l’émetteur ni à un étranger à l’appel', async () => {
    const sa = await connect(a), sb = await connect(b), sc = await connect(c);
    await call(sa, 'gcall:join', { conversationId: group });
    await call(sb, 'gcall:join', { conversationId: group });
    const got = once(sb, 'gcall:caption');
    const mine = quiet(sa, 'gcall:caption'), outsider = quiet(sc, 'gcall:caption');
    sa.emit('gcall:caption', { conversationId: group, text: '  Bonjour   à tous  ', final: true });
    const m = await got;
    assert.equal(m.text, 'Bonjour à tous'); assert.equal(m.from, w.ids.stu1); assert.equal(m.final, true); assert.ok(m.name);
    assert.equal(await mine, true, 'pas d’écho vers l’émetteur'); assert.equal(await outsider, true, 'un non-membre ne reçoit rien');
  });
  test('texte tronqué à 240 caractères, vide ignoré, flux limité, et rien n’est enregistré dans la conversation', async () => {
    const sa = await connect(a), sb = await connect(b), sc = await connect(c);
    await call(sa, 'gcall:join', { conversationId: group }); await call(sb, 'gcall:join', { conversationId: group });
    const before = db.get<any>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', group).n;
    const first = once(sb, 'gcall:caption');
    sa.emit('gcall:caption', { conversationId: group, text: 'x'.repeat(500) });
    assert.equal((await first).text.length, 240);
    let n = 0; sb.on('gcall:caption', () => { n++; });
    sa.emit('gcall:caption', { conversationId: group, text: '   ' }); sa.emit('gcall:caption', { conversationId: group, text: 42 });
    for (let i = 0; i < 20; i++) sa.emit('gcall:caption', { conversationId: group, text: 'ligne ' + i });
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(n >= 1 && n <= 6, 'au plus 6 lignes par seconde, reçu ' + n);
    // quelqu'un qui n'est pas dans l'appel ne peut pas émettre
    const spy = quiet(sb, 'gcall:caption'); sc.emit('gcall:caption', { conversationId: group, text: 'intrus' });
    assert.equal(await spy, true, 'un intrus ne peut rien émettre');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', group).n, before, 'aucune trace dans la conversation');
  });
});
