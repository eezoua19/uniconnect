import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import type { World, Client } from './helpers.ts';

// Fichiers partagés, gestion des groupes, sondages anonymes ou à durée limitée, rappels.
const { boot, as, db } = await import('./helpers.ts');
const { closeDuePolls, sendReminders } = await import('../src/modules/chatPlus.ts');

let w: World;
let a: Client, b: Client, c: Client;
let group: number, direct: number;
const sockets: Socket[] = [];
let seq = 0;
const cid = () => `test-grp-${++seq}`;
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const send = async (who: Client, conv: number, body: string, extra = {}) => (await who.post(`/api/chat/conversations/${conv}/messages`, { body, client_id: cid(), ...extra })).json;
const roles = async (who: Client) => Object.fromEntries((await who.get('/api/chat/conversations')).json.find((x: any) => x.id === group).members.map((m: any) => [m.id, m.role]));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function upload(who: Client, name: string, type: string, data: Buffer) {
  const f = new FormData();
  f.append('scope', 'chat');
  f.append('file', new Blob([new Uint8Array(data)], { type }), name);
  const r = await fetch(`${w.base}/api/files`, { method: 'POST', body: f, headers: { cookie: who.cookie, origin: w.base } });
  assert.equal(r.status, 201);
  return ((await r.json()) as any).id as number;
}

before(async () => {
  w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3');
  group = (await a.post('/api/chat/conversations', { kind: 'group', title: 'Projet', member_ids: [w.ids.stu2] })).json.id;
  direct = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
});
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });

describe('Sondage anonyme et durée', () => {
  test('anonyme : personne ne reçoit le nom des votants, ni par la page ni en direct ; chacun retrouve son choix', async () => {
    const s: Socket = await new Promise((ok, ko) => { const x = io(w.base, { extraHeaders: { cookie: a.cookie }, transports: ['websocket'], reconnection: false }); sockets.push(x); x.on('connect', () => ok(x)); x.on('connect_error', ko); });
    const p = (await a.post(`/api/chat/conversations/${group}/polls`, { question: 'Qui est perdu ?', options: ['Moi', 'Pas moi'], anonymous: true, client_id: cid() })).json;
    assert.equal(p.poll.anonymous, true);
    const live = new Promise<any>((ok) => s.once('message_updated', ok));
    const mine = (await b.put(`/api/chat/messages/${p.id}/vote`, { option_ids: [p.poll.options[0].id] })).json.poll;
    assert.deepEqual(mine.mine, [p.poll.options[0].id]);
    const seen = (await live).poll;
    assert.equal(seen.options[0].count, 1); assert.equal(seen.people, 1);
    assert.deepEqual(seen.options.map((o: any) => o.voters), [[], []]);
    assert.equal('mine' in seen, false);
    const page = (await a.get(`/api/chat/conversations/${group}/messages`)).json.messages.find((m: any) => m.id === p.id).poll;
    assert.deepEqual(page.options.map((o: any) => o.voters), [[], []]); assert.deepEqual(page.mine, []);
    assert.deepEqual((await b.get(`/api/chat/conversations/${group}/messages`)).json.messages.find((m: any) => m.id === p.id).poll.mine, mine.mine);
  });
  test('date de fin : vote refusé dès l’heure passée, sondage terminé une seule fois, auteur prévenu', async () => {
    const make = (closes_at: string) => a.post(`/api/chat/conversations/${group}/polls`, { question: 'Quel jour ?', options: ['Lundi', 'Mardi'], closes_at, client_id: cid() });
    assert.equal((await make(inMs(-1000))).status, 400);
    assert.equal((await make(inMs(400 * 86400_000))).status, 400);
    const p = (await make(inMs(3600_000))).json;
    assert.equal(p.poll.closed_at, null);
    assert.equal(closeDuePolls(), 0);
    db.run('UPDATE polls SET closes_at = ? WHERE message_id = ?', inMs(-1000), p.id);
    assert.equal((await b.put(`/api/chat/messages/${p.id}/vote`, { option_ids: [p.poll.options[0].id] })).status, 400);
    assert.equal(closeDuePolls(), 1); assert.equal(closeDuePolls(), 0);
    assert.equal(db.all('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu1, `poll-end:${p.id}`).length, 1);
  });
});

describe('Fichiers partagés', () => {
  test('photos, documents et liens séparés ; message supprimé exclu ; réservé aux membres', async () => {
    const photo = await send(b, group, '', { file_id: await upload(b, 'tableau.png', 'image/png', PNG) });
    const doc = await send(a, group, '', { file_id: await upload(a, 'cours.txt', 'text/plain', Buffer.from('bonjour')) });
    const link = await send(a, group, 'À lire : https://exemple.ci/cours');
    const gone = await send(a, group, 'https://exemple.ci/efface');
    await a.del(`/api/chat/messages/${gone.id}`);
    const list = async (kind: string) => (await b.get(`/api/chat/conversations/${group}/shared?kind=${kind}`)).json;
    assert.deepEqual((await list('photos')).items.map((m: any) => m.id), [photo.id]);
    assert.deepEqual((await list('documents')).items.map((m: any) => m.file_name), ['cours.txt']);
    assert.equal((await list('documents')).items[0].id, doc.id);
    assert.deepEqual((await list('links')).items.map((m: any) => m.id), [link.id]);
    assert.equal((await b.get(`/api/chat/conversations/${group}/shared?kind=tout`)).status, 422);
    assert.equal((await c.get(`/api/chat/conversations/${group}/shared?kind=photos`)).status, 404);
  });
  test('au-delà de 30, la suite se demande', async () => {
    for (let i = 0; i < 31; i++) db.run('INSERT INTO messages(conversation_id, sender_id, body, client_id) VALUES (?,?,?,?)', direct, w.ids.stu1, `https://exemple.ci/${i}`, cid());
    const p1 = (await a.get(`/api/chat/conversations/${direct}/shared?kind=links`)).json;
    assert.equal(p1.items.length, 30); assert.equal(p1.more, true);
    const p2 = (await a.get(`/api/chat/conversations/${direct}/shared?kind=links&before=${p1.items.at(-1).id}`)).json;
    assert.equal(p2.items.length, 1); assert.equal(p2.more, false);
  });
});

describe('Gestion du groupe', () => {
  test('un simple membre ne gère rien ; un responsable nommé ajoute, retire et renomme', async () => {
    assert.equal((await b.patch(`/api/chat/conversations/${group}`, { title: 'Pirate' })).status, 403);
    assert.equal((await b.post(`/api/chat/conversations/${group}/members`, { user_ids: [w.ids.stu3] })).status, 403);
    assert.equal((await b.put(`/api/chat/conversations/${group}/members/${w.ids.stu2}/admin`, { admin: true })).status, 403);
    assert.equal((await c.patch(`/api/chat/conversations/${group}`, { title: 'Pirate' })).status, 404);
    assert.equal((await a.patch(`/api/chat/conversations/${direct}`, { title: 'Privé' })).status, 403);
    assert.equal((await a.put(`/api/chat/conversations/${group}/members/${w.ids.stu2}/admin`, { admin: true })).status, 200);
    assert.equal((await b.post(`/api/chat/conversations/${group}/members`, { user_ids: [w.ids.stu3, w.ids.stu3] })).status, 200);
    assert.equal(db.all("SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key LIKE 'group-add:%'", w.ids.stu3).length, 1);
    assert.deepEqual(await roles(c), { [w.ids.stu1]: 'owner', [w.ids.stu2]: 'admin', [w.ids.stu3]: 'member' });
    assert.equal((await b.patch(`/api/chat/conversations/${group}`, { title: 'Projet final' })).status, 200);
    assert.equal((await b.del(`/api/chat/conversations/${group}/members/${w.ids.stu1}`)).status, 403, 'le créateur ne se retire pas');
    assert.equal((await b.put(`/api/chat/conversations/${group}/members/${w.ids.stu1}/admin`, { admin: false })).status, 400);
    assert.equal((await b.del(`/api/chat/conversations/${group}/members/${w.ids.stu3}`)).status, 200);
    assert.equal((await c.get(`/api/chat/conversations/${group}/messages`)).status, 404);
  });
  test('photo : image seulement, remplacée sans laisser l’ancienne, vue des seuls membres', async () => {
    const set = (who: Client, id: number | null) => who.patch(`/api/chat/conversations/${group}`, { avatar_file_id: id });
    assert.equal((await set(a, await upload(a, 'note.txt', 'text/plain', Buffer.from('x')))).status, 400);
    assert.equal((await set(a, await upload(b, 'autre.png', 'image/png', PNG))).status, 400, 'fichier d’une autre personne');
    const sent = db.get<any>("SELECT file_id FROM messages WHERE conversation_id = ? AND file_id IS NOT NULL AND sender_id = ?", group, w.ids.stu2);
    assert.equal((await set(b, sent.file_id)).status, 400, 'image déjà dans un message');
    const one = await upload(a, 'un.png', 'image/png', PNG), two = await upload(a, 'deux.png', 'image/png', PNG);
    assert.equal((await set(a, one)).status, 200); assert.equal((await set(a, two)).status, 200);
    assert.equal(db.get('SELECT 1 FROM files WHERE id = ?', one), undefined);
    assert.equal((await b.get('/api/chat/conversations')).json.find((x: any) => x.id === group).avatar_file_id, two);
    const see = async (who: Client) => (await fetch(`${w.base}/api/files/${two}/preview`, { headers: { cookie: who.cookie } })).status;
    assert.equal(await see(b), 200); assert.equal(await see(c), 403);
    assert.equal((await set(a, null)).status, 200);
  });
  test('le créateur parti, le groupe garde un responsable ; revenu, il est simple membre', async () => {
    await a.put(`/api/chat/conversations/${group}/members/${w.ids.stu2}/admin`, { admin: false });
    await a.del(`/api/chat/conversations/${group}/members/${w.ids.stu1}`);
    assert.deepEqual(await roles(b), { [w.ids.stu2]: 'admin' });
    await b.post(`/api/chat/conversations/${group}/members`, { user_ids: [w.ids.stu1] });
    assert.equal((await roles(b))[w.ids.stu1], 'member');
  });
  test('conversation privée : personne ne peut en retirer l’autre ; personne bloquée non ajoutée', async () => {
    assert.equal((await a.del(`/api/chat/conversations/${direct}/members/${w.ids.stu2}`)).status, 403);
    await c.put(`/api/chat/blocks/${w.ids.stu2}`, { blocked: true });
    assert.equal((await b.post(`/api/chat/conversations/${group}/members`, { user_ids: [w.ids.stu3] })).status, 403);
    await c.put(`/api/chat/blocks/${w.ids.stu2}`, { blocked: false });
  });
});

describe('Rappels', () => {
  test('créer, déplacer, recevoir une seule fois ; personne d’autre ne le voit', async () => {
    const m = await send(b, direct, 'Salle C3 à 15h');
    assert.equal((await a.put(`/api/chat/messages/${m.id}/reminder`, { remind_at: inMs(-1000) })).status, 400);
    assert.equal((await c.put(`/api/chat/messages/${m.id}/reminder`, { remind_at: inMs(3600_000) })).status, 404);
    await a.put(`/api/chat/messages/${m.id}/reminder`, { remind_at: inMs(3600_000) });
    assert.equal((await a.put(`/api/chat/messages/${m.id}/reminder`, { remind_at: inMs(7200_000) })).status, 200);
    assert.equal((await a.get('/api/chat/reminders')).json.length, 1);
    assert.equal((await b.get('/api/chat/reminders')).json.length, 0);
    assert.equal((await a.get(`/api/chat/conversations/${direct}/messages`)).json.reminders[0].message_id, m.id);
    assert.deepEqual((await b.get(`/api/chat/conversations/${direct}/messages`)).json.reminders, []);
    assert.equal(sendReminders(), 0);
    assert.equal(sendReminders(inMs(7300_000)), 1); assert.equal(sendReminders(inMs(7300_000)), 0);
    const n = db.all<any>("SELECT title, body, link FROM notifications WHERE user_id = ? AND dedupe_key LIKE 'reminder:%'", w.ids.stu1);
    assert.deepEqual(n.map((x) => ({ ...x })), [{ title: 'Rappel', body: 'Salle C3 à 15h', link: `/chat/${direct}?m=${m.id}` }]);
  });
  test('annuler ; message supprimé ou groupe quitté : rien n’est envoyé', async () => {
    const m1 = await send(b, direct, 'À annuler'), m2 = await send(b, direct, 'À supprimer'), m3 = await send(b, group, 'Dans le groupe');
    for (const m of [m1, m2, m3]) assert.equal((await a.put(`/api/chat/messages/${m.id}/reminder`, { remind_at: inMs(3600_000) })).status, 200);
    assert.equal((await a.del(`/api/chat/messages/${m1.id}/reminder`)).status, 200);
    assert.equal((await a.del(`/api/chat/messages/${m1.id}/reminder`)).status, 404);
    await b.del(`/api/chat/messages/${m2.id}`);
    await a.del(`/api/chat/conversations/${group}/members/${w.ids.stu1}`);
    assert.equal(sendReminders(inMs(3700_000)), 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM message_reminders').n, 0);
  });
});
