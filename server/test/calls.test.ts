import './env.ts';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { resetCalls } from '../src/lib/calls.ts';

let w: World;
let a: Client, b: Client, c: Client;
let conv: number;
const sockets: Socket[] = [];
before(async () => {
  w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3');
  conv = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
});
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });
beforeEach(() => resetCalls());

function connect(client: Client): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
    sockets.push(s); s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
}
const once = (s: Socket, ev: string, ms = 2500) => new Promise<any>((res, rej) => { const t = setTimeout(() => rej(new Error(`délai dépassé : ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });
const call = (s: Socket, ev: string, p: any) => new Promise<any>((res) => s.emit(ev, p, res));
const quiet = async (s: Socket, ev: string, ms = 300) => { let got = false; const f = () => { got = true; }; s.on(ev, f); await new Promise((r) => setTimeout(r, ms)); s.off(ev, f); return !got; };
const lastBody = () => db.get<any>('SELECT body FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1', conv)?.body;

describe('Appels voix et vidéo', () => {
  test('configuration : STUN fourni, authentification obligatoire', async () => {
    const r = await a.get('/api/chat/call-config');
    assert.equal(r.status, 200); assert.equal(r.json.enabled, true);
    assert.ok(r.json.iceServers[0].urls.length > 0);
    assert.equal((await (await fetch(`${w.base}/api/chat/call-config`)).status), 401);
  });

  test('appel complet : sonnerie, acceptation, échange de signaux, fin avec durée dans la conversation', async () => {
    const sa = await connect(a), sb = await connect(b);
    const inc = once(sb, 'call:incoming');
    const r = await call(sa, 'call:invite', { conversationId: conv, video: true });
    assert.equal(r.ok, true);
    const i = await inc;
    assert.equal(i.id, r.id); assert.equal(i.video, true); assert.equal(i.conversationId, conv); assert.ok(i.from.name.length > 0);
    const accepted = once(sa, 'call:accepted');
    sb.emit('call:answer', { id: r.id, accept: true });
    await accepted;
    const sigB = once(sb, 'call:signal'); sa.emit('call:signal', { id: r.id, data: { sdp: 'offre' } });
    assert.deepEqual((await sigB).data, { sdp: 'offre' });
    const sigA = once(sa, 'call:signal'); sb.emit('call:signal', { id: r.id, data: { sdp: 'reponse' } });
    assert.deepEqual((await sigA).data, { sdp: 'reponse' });
    const ended = once(sa, 'call:ended');
    sb.emit('call:end', { id: r.id });
    assert.equal((await ended).reason, 'ended');
    assert.match(lastBody(), /^Appel vidéo · \d+ s$/);
  });

  test('un tiers ne reçoit jamais les signaux et ne peut pas intervenir', async () => {
    const sa = await connect(a), sb = await connect(b), sc = await connect(c);
    const r = await call(sa, 'call:invite', { conversationId: conv, video: false });
    sb.emit('call:answer', { id: r.id, accept: true }); await once(sa, 'call:accepted');
    sc.emit('call:signal', { id: r.id, data: { sdp: 'intrus' } });
    sc.emit('call:end', { id: r.id });
    assert.ok(await quiet(sb, 'call:signal'));
    assert.ok(await quiet(sb, 'call:ended'));
    sa.emit('call:end', { id: r.id });
  });

  test('refus : l’appelant est prévenu, trace « refusé » ; sans réponse : « manqué »', async () => {
    const sa = await connect(a), sb = await connect(b);
    const r = await call(sa, 'call:invite', { conversationId: conv, video: false });
    const ended = once(sa, 'call:ended'); sb.emit('call:answer', { id: r.id, accept: false });
    assert.equal((await ended).reason, 'declined'); assert.equal(lastBody(), 'Appel vocal refusé');
    const r2 = await call(sa, 'call:invite', { conversationId: conv, video: false });
    const cancelled = once(sb, 'call:ended'); sa.emit('call:end', { id: r2.id });
    assert.equal((await cancelled).reason, 'cancelled'); assert.equal(lastBody(), 'Appel vocal annulé');
  });

  test('le destinataire hors ligne ne sonne pas : refus clair + trace « manqué »', async () => {
    sockets.splice(0).forEach((s) => s.close()); await new Promise((x) => setTimeout(x, 300));   // plus personne de connecté
    const sa = await connect(a);
    const r = await call(sa, 'call:invite', { conversationId: conv, video: false });
    assert.match(r.error, /pas connectée/);
    assert.equal(lastBody(), 'Appel vocal manqué');
  });

  test('occupé, bloqué, conversation de groupe ou étrangère : refusés', async () => {
    const sa = await connect(a), sb = await connect(b), sc = await connect(c);
    const r = await call(sa, 'call:invite', { conversationId: conv, video: false });
    assert.match((await call(sa, 'call:invite', { conversationId: conv, video: false })).error, /déjà en appel/);
    assert.match((await call(sc, 'call:invite', { conversationId: conv, video: false })).error, /introuvable/i);
    sa.emit('call:end', { id: r.id }); await new Promise((x) => setTimeout(x, 150));
    const grp = (await a.post('/api/chat/conversations', { kind: 'group', title: 'Groupe appel', member_ids: [w.ids.stu2, w.ids.stu3] })).json.id;
    assert.match((await call(sa, 'call:invite', { conversationId: grp, video: false })).error, /conversation privée/);
    await b.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: true });
    assert.match((await call(sa, 'call:invite', { conversationId: conv, video: false })).error, /plus appeler/);
    await b.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: false });
    void sb;
  });

  test('coupure de connexion pendant l’appel : l’autre personne est prévenue', async () => {
    const sa = await connect(a), sb = await connect(b);
    const r = await call(sa, 'call:invite', { conversationId: conv, video: false });
    sb.emit('call:answer', { id: r.id, accept: true }); await once(sa, 'call:accepted');
    const ended = once(sb, 'call:ended'); sa.close();
    assert.equal((await ended).reason, 'dropped');
  });

  test('trop d’appels en une minute : limités', async () => {
    sockets.splice(0).forEach((s) => s.close()); await new Promise((x) => setTimeout(x, 300));
    const sa = await connect(a); let last: any;
    for (let i = 0; i < 7; i++) last = await call(sa, 'call:invite', { conversationId: conv, video: false });   // hors ligne : manqué à chaque fois
    assert.match(last.error, /Trop d’appels/);
  });
});
