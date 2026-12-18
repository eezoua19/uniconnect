import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { purgeStatuses } from '../src/modules/status.ts';

let w: World;
let a: Client, b: Client, c: Client, t: Client;
let conv: number;
const sockets: Socket[] = [];
before(async () => {
  w = await boot();
  a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3'); t = await as(w, 'teacher');
  // stu1 et stu3 sont contacts (conversation privée) ; stu2 est dans la même promo que stu1 (GL L2) sans être contact
  conv = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu3 })).json.id;
});
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });

function connect(client: Client): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
}
const once = (s: Socket, ev: string, ms = 3000) => new Promise<any>((res, rej) => { const tm = setTimeout(() => rej(new Error(`timeout ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(tm); res(p); }); });
const cid = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const feedOf = async (cl: Client) => (await cl.get('/api/status')).json;

describe('Statuts — publication et visibilité', () => {
  let contactsOnly: number, promo: number;
  test('un statut texte vide ou une photo absente est refusé', async () => {
    assert.equal((await a.post('/api/status', { kind: 'text', body: '  ' })).status, 400);
    assert.equal((await a.post('/api/status', { kind: 'image' })).status, 400);
    assert.equal((await a.post('/api/status', { kind: 'text', body: 'x', bg: 'vert-whatsapp' })).status, 422);
  });
  test('publier un statut le rend visible des contacts en temps réel, expiration dans 24 h', async () => {
    const sc = await connect(c);
    const got = once(sc, 'status');
    const r = await a.post('/api/status', { kind: 'text', body: 'J-3 avant la soutenance', bg: 'ambre' });
    assert.equal(r.status, 201); contactsOnly = r.json.id;
    assert.deepEqual(await got, { userId: w.ids.stu1 });
    const ttl = Date.parse(r.json.expires_at) - Date.now();
    assert.ok(ttl > 23.9 * 3600_000 && ttl <= 24 * 3600_000);
    const feed = await feedOf(c);
    assert.equal(feed.feed.length, 1);
    assert.equal(feed.feed[0].user.id, w.ids.stu1);
    assert.equal(feed.feed[0].statuses[0].body, 'J-3 avant la soutenance');
    assert.equal(feed.feed[0].all_seen, false);
  });
  test('un statut « contacts » n’est pas visible de la promo ni d’un inconnu', async () => {
    assert.equal((await feedOf(b)).feed.length, 0);
    assert.equal((await feedOf(t)).feed.length, 0);
    assert.equal((await b.post(`/api/status/${contactsOnly}/view`, {})).status, 404);
    assert.equal((await t.post(`/api/status/${contactsOnly}/reply`, { body: 'Salut', client_id: cid() })).status, 404);
  });
  test('ouvrir une conversation vide ne donne pas accès aux statuts de l’autre', async () => {
    assert.equal((await t.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu1 })).status < 300, true);
    assert.equal((await feedOf(t)).feed.length, 0);
    assert.equal((await t.post(`/api/status/${contactsOnly}/view`, {})).status, 404);
  });
  test('un statut « promo » est visible de la même filière et du même niveau', async () => {
    const r = await a.post('/api/status', { kind: 'text', body: 'Révision ce soir à la bibliothèque', audience: 'promo' });
    promo = r.json.id;
    const fb = await feedOf(b);
    assert.deepEqual(fb.feed[0].statuses.map((s: any) => s.id), [promo]);
    assert.equal((await feedOf(c)).feed[0].statuses.length, 2); // le contact voit les deux
    assert.equal((await feedOf(t)).feed.length, 0);
  });
  test('l’auteur voit ses statuts et qui les a vus ; personne d’autre ne voit cette liste', async () => {
    assert.equal((await c.post(`/api/status/${contactsOnly}/view`, {})).status, 200);
    await c.post(`/api/status/${contactsOnly}/view`, {}); // idempotent
    const mine = (await feedOf(a)).mine;
    assert.equal(mine.find((s: any) => s.id === contactsOnly).view_count, 1);
    const views = await a.get(`/api/status/${contactsOnly}/views`);
    assert.deepEqual(views.json.map((v: any) => v.id), [w.ids.stu3]);
    assert.equal((await c.get(`/api/status/${contactsOnly}/views`)).status, 404);
    // La vue est marquée pour le spectateur
    const fc = await feedOf(c);
    assert.equal(fc.feed[0].statuses.find((s: any) => s.id === contactsOnly).seen, true);
  });
  test('le blocage masque les statuts dans les deux sens', async () => {
    await c.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: true });
    assert.equal((await feedOf(c)).feed.length, 0);
    assert.equal((await c.post(`/api/status/${promo}/view`, {})).status, 404);
    await c.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: false });
    assert.equal((await feedOf(c)).feed.length, 1);
  });
  test('répondre à un statut envoie un message privé qui cite le statut', async () => {
    const r = await b.post(`/api/status/${promo}/reply`, { body: 'Je viens !', client_id: cid() });
    assert.equal(r.status, 201);
    assert.equal(r.json.message.status_reply.preview, 'Révision ce soir à la bibliothèque');
    const msgs = (await a.get(`/api/chat/conversations/${r.json.conversation_id}/messages`)).json.messages;
    assert.equal(msgs.at(-1).body, 'Je viens !');
    assert.equal(msgs.at(-1).status_reply.expired, false);
    assert.equal((await a.post(`/api/status/${promo}/reply`, { body: 'moi', client_id: cid() })).status, 400);
  });
  test('seul l’auteur peut supprimer son statut', async () => {
    assert.equal((await c.del(`/api/status/${contactsOnly}`)).status, 404);
    assert.equal((await a.del(`/api/status/${contactsOnly}`)).status, 200);
    assert.ok(!(await feedOf(c)).feed[0].statuses.some((s: any) => s.id === contactsOnly));
  });
});

describe('Statuts — photos et expiration', () => {
  test('une photo de statut n’est lisible que par le public du statut', async () => {
    const up = await a.upload('photo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), 'status');
    assert.equal(up.status, 201);
    const s = await a.post('/api/status', { kind: 'image', file_id: up.json.id, body: 'Amphi plein !' });
    assert.equal(s.status, 201);
    assert.equal((await c.get(`/api/files/${up.json.id}/preview`)).status, 200);
    assert.equal((await t.get(`/api/files/${up.json.id}/preview`)).status, 403);
  });
  test('un statut expiré disparaît du fil, sa photo devient illisible, puis la purge l’efface', async () => {
    const s = db.get<any>("SELECT id, file_id FROM statuses WHERE kind = 'image'");
    db.run('UPDATE statuses SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), s.id);
    assert.ok(!(await feedOf(c)).feed.some((g: any) => g.statuses.some((x: any) => x.id === s.id)));
    assert.equal((await c.get(`/api/files/${s.file_id}/preview`)).status, 403);
    assert.ok(purgeStatuses() >= 1);
    assert.equal(db.get('SELECT 1 AS x FROM statuses WHERE id = ?', s.id), undefined);
    assert.equal(db.get('SELECT 1 AS x FROM files WHERE id = ?', s.file_id), undefined);
  });
  test('une réponse à un statut expiré garde l’extrait, marqué comme expiré', async () => {
    const st = (await a.post('/api/status', { kind: 'text', body: 'Éphémère', audience: 'promo' })).json.id;
    const r = await b.post(`/api/status/${st}/reply`, { body: 'Vu !', client_id: cid() });
    db.run('UPDATE statuses SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), st);
    purgeStatuses();
    const msgs = (await b.get(`/api/chat/conversations/${r.json.conversation_id}/messages`)).json.messages;
    assert.deepEqual(msgs.at(-1).status_reply, { id: null, preview: 'Éphémère', expired: true });
  });
});

describe('UniChat — reçu, réponses et réactions', () => {
  test('« reçu » est émis quand le destinataire est connecté, « lu » à la lecture', async () => {
    const sa = await connect(a);
    const sc = await connect(c);
    const delivered = once(sa, 'delivered');
    const arrived = once(sc, 'message');
    const m = await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'Tu es là ?', client_id: cid() });
    await arrived;
    const d = await delivered;
    assert.deepEqual(d, { conversationId: conv, userId: w.ids.stu3, lastDeliveredId: m.json.id });
    const list = (await a.get('/api/chat/conversations')).json.find((x: any) => x.id === conv);
    assert.equal(list.others_delivered_id, m.json.id);
    assert.ok(list.others_read_id < m.json.id);
    await c.post(`/api/chat/conversations/${conv}/read`, { last_id: m.json.id });
    const list2 = (await a.get('/api/chat/conversations')).json.find((x: any) => x.id === conv);
    assert.equal(list2.others_read_id, m.json.id);
  });
  test('charger ses conversations marque les messages comme reçus', async () => {
    const other = (await b.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.teacher })).json.id;
    const m = await b.post(`/api/chat/conversations/${other}/messages`, { body: 'Bonjour Monsieur', client_id: cid() });
    const read = () => db.get<any>('SELECT last_delivered_id FROM conversation_members WHERE conversation_id = ? AND user_id = ?', other, w.ids.teacher).last_delivered_id;
    assert.ok(read() < m.json.id);
    await t.get('/api/chat/conversations');
    assert.equal(read(), m.json.id);
  });
  test('une réponse cite le message d’origine, qui doit appartenir à la conversation', async () => {
    const orig = await c.post(`/api/chat/conversations/${conv}/messages`, { body: 'Exercice 3 ?', client_id: cid() });
    const r = await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'Jointure externe', reply_to_id: orig.json.id, client_id: cid() });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.reply_to, { id: orig.json.id, sender_id: w.ids.stu3, body: 'Exercice 3 ?', deleted: false, has_file: false, voice: false });
    const foreign = db.get<any>('SELECT id FROM messages WHERE conversation_id != ? LIMIT 1', conv).id;
    assert.equal((await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'x', reply_to_id: foreign, client_id: cid() })).status, 400);
  });
  test('réactions : une par personne, la même la retire, liste fermée, réservée aux membres', async () => {
    const m = (await a.post(`/api/chat/conversations/${conv}/messages`, { body: 'Merci !', client_id: cid() })).json;
    const sa = sockets[sockets.length - 2];
    const ev = once(sa, 'reaction');
    assert.deepEqual((await c.put(`/api/chat/messages/${m.id}/reaction`, { emoji: '❤️' })).json.reactions, [{ user_id: w.ids.stu3, emoji: '❤️' }]);
    assert.equal((await ev).messageId, m.id);
    assert.deepEqual((await c.put(`/api/chat/messages/${m.id}/reaction`, { emoji: '👍' })).json.reactions, [{ user_id: w.ids.stu3, emoji: '👍' }]);
    assert.deepEqual((await c.put(`/api/chat/messages/${m.id}/reaction`, { emoji: '👍' })).json.reactions, []);
    assert.equal((await c.put(`/api/chat/messages/${m.id}/reaction`, { emoji: '🍕' })).status, 400);
    assert.equal((await b.put(`/api/chat/messages/${m.id}/reaction`, { emoji: '👍' })).status, 404);
    await c.put(`/api/chat/messages/${m.id}/reaction`, { emoji: '😂' });
    const listed = (await a.get(`/api/chat/conversations/${conv}/messages`)).json.messages.find((x: any) => x.id === m.id);
    assert.deepEqual(listed.reactions, [{ user_id: w.ids.stu3, emoji: '😂' }]);
    await a.del(`/api/chat/messages/${m.id}`);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM message_reactions WHERE message_id = ?', m.id).n, 0);
  });
});
