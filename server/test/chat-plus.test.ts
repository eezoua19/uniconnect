import './env.ts';
process.env.LINK_PREVIEWS = 'true';
process.env.LINK_PREVIEWS_LOCAL = 'true';   // les tests lisent une page servie sur cette machine ; jamais possible hors test
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import type { World, Client } from './helpers.ts';

const { boot, as, db, iso } = await import('./helpers.ts');
const { sendScheduled } = await import('../src/modules/chatPlus.ts');
const { ensurePreview, firstLink, isPublicIp, parsePage } = await import('../src/lib/linkPreview.ts');
const { config } = await import('../src/config.ts');

let w: World;
let a: Client, b: Client, c: Client;
let group: number, direct: number, other: number;
const sockets: Socket[] = [];
let seq = 0;
const cid = () => `test-plus-${++seq}`;
const send = async (who: Client, conv: number, body: string, extra = {}) => (await who.post(`/api/chat/conversations/${conv}/messages`, { body, client_id: cid(), ...extra })).json;
const load = async (who: Client, conv: number, q = '') => (await who.get(`/api/chat/conversations/${conv}/messages${q}`)).json;

before(async () => {
  w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3');
  group = (await a.post('/api/chat/conversations', { kind: 'group', title: 'Projet', member_ids: [w.ids.stu2] })).json.id;
  direct = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
  other = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu3 })).json.id;
});
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });

function connect(client: Client): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
    sockets.push(s); s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
}
const once = (s: Socket, ev: string, ms = 3000) => new Promise<any>((res, rej) => { const t = setTimeout(() => rej(new Error(`délai dépassé : ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });

describe('Sondages', () => {
  test('créer, voter, changer d’avis, terminer ; chacun voit le résultat en direct', async () => {
    const r = await a.post(`/api/chat/conversations/${group}/polls`, { question: 'Réunion quel jour ?', options: ['Lundi', 'Mardi'], client_id: cid() });
    assert.equal(r.status, 201);
    const [lun, mar] = r.json.poll.options;
    const sa = await connect(a);
    const live = once(sa, 'message_updated');
    assert.equal((await b.put(`/api/chat/messages/${r.json.id}/vote`, { option_ids: [lun.id] })).status, 200);
    assert.deepEqual((await live).poll.options[0].voters, [w.ids.stu2]);
    const again = (await b.put(`/api/chat/messages/${r.json.id}/vote`, { option_ids: [mar.id] })).json.poll.options;
    assert.deepEqual(again.map((o: any) => o.voters), [[], [w.ids.stu2]]);
    assert.equal((await b.put(`/api/chat/messages/${r.json.id}/vote`, { option_ids: [lun.id, mar.id] })).status, 400);
    assert.equal((await b.put(`/api/chat/messages/${r.json.id}/vote`, { option_ids: [999999] })).status, 400);
    assert.equal((await c.put(`/api/chat/messages/${r.json.id}/vote`, { option_ids: [lun.id] })).status, 404);
    assert.equal((await b.post(`/api/chat/messages/${r.json.id}/poll/close`)).status, 403);
    assert.ok((await a.post(`/api/chat/messages/${r.json.id}/poll/close`)).json.poll.closed_at);
    assert.equal((await b.put(`/api/chat/messages/${r.json.id}/vote`, { option_ids: [lun.id] })).status, 400);
    assert.equal((await a.get('/api/chat/conversations')).json.find((x: any) => x.id === group).last_message.poll, 1);
  });
  test('choix multiples ; refus hors groupe, choix en double, non-membre', async () => {
    const r = (await a.post(`/api/chat/conversations/${group}/polls`, { question: 'Quels sujets ?', options: ['A', 'B', 'C'], multiple: true, client_id: cid() })).json;
    const ids = r.poll.options.map((o: any) => o.id);
    assert.equal((await b.put(`/api/chat/messages/${r.id}/vote`, { option_ids: [ids[0], ids[2]] })).json.poll.options.filter((o: any) => o.voters.length).length, 2);
    const p = { question: 'Question ?', options: ['A', 'B'] };
    assert.equal((await a.post(`/api/chat/conversations/${direct}/polls`, { ...p, client_id: cid() })).status, 400);
    assert.equal((await a.post(`/api/chat/conversations/${group}/polls`, { ...p, options: ['Oui', 'oui '], client_id: cid() })).status, 400);
    assert.equal((await c.post(`/api/chat/conversations/${group}/polls`, { ...p, client_id: cid() })).status, 404);
  });
});

describe('Épingler, favoris, chercher', () => {
  test('épinglé pour tous, 5 au maximum, retiré quand le message est supprimé', async () => {
    const ms = []; for (let i = 0; i < 6; i++) ms.push(await send(a, group, `à épingler ${i}`));
    for (const m of ms.slice(0, 5)) assert.equal((await b.put(`/api/chat/messages/${m.id}/pin`, { pinned: true })).status, 200);
    assert.equal((await b.put(`/api/chat/messages/${ms[5].id}/pin`, { pinned: true })).status, 400);
    assert.equal((await c.put(`/api/chat/messages/${ms[0].id}/pin`, { pinned: true })).status, 404);
    assert.equal((await load(a, group)).pins.length, 5);
    await a.del(`/api/chat/messages/${ms[0].id}`);
    for (const m of ms.slice(2, 5)) await a.put(`/api/chat/messages/${m.id}/pin`, { pinned: false });
    assert.deepEqual((await load(a, group)).pins.map((p: any) => p.id), [ms[1].id]);
  });
  test('un favori est personnel et disparaît si l’on quitte la conversation', async () => {
    const m = await send(a, group, 'à garder');
    await b.put(`/api/chat/messages/${m.id}/star`, { starred: true });
    assert.deepEqual((await load(b, group)).starred, [m.id]);
    assert.deepEqual((await load(a, group)).starred, []);
    assert.equal((await b.get('/api/chat/starred')).json[0].title, 'Projet');
    assert.deepEqual((await a.get('/api/chat/starred')).json, []);
    assert.equal((await c.put(`/api/chat/messages/${m.id}/star`, { starred: true })).status, 404);
    await b.put(`/api/chat/messages/${m.id}/star`, { starred: false });
    assert.deepEqual((await b.get('/api/chat/starred')).json, []);
  });
  test('recherche limitée à la conversation, et accès à un vieux message au milieu de son contexte', async () => {
    const first = await send(a, other, 'aiguille dans la botte');
    for (let i = 0; i < 70; i++) await send(a, other, `foin ${i}`);
    await send(a, direct, 'aiguille ailleurs');
    const hits = (await c.get(`/api/chat/conversations/${other}/search?q=aiguille`)).json;
    assert.deepEqual(hits.map((h: any) => h.id), [first.id]);
    assert.equal((await b.get(`/api/chat/conversations/${other}/search?q=aiguille`)).status, 404);
    assert.deepEqual((await c.get(`/api/chat/conversations/${other}/search?q=${encodeURIComponent('%%')}`)).json, []);
    const page = await load(c, other);
    assert.equal(page.messages.length, 60); assert.equal(page.more, true);
    const all = await load(c, other, `?from=${first.id}`);
    assert.ok(all.messages.length >= 71); assert.equal(all.more, false);
  });
});

describe('Mentions', () => {
  test('la personne citée est prévenue, pas celle dont le nom ne fait que commencer pareil', async () => {
    const u = db.get<any>('SELECT first_name, last_name FROM users WHERE id = ?', w.ids.stu2);
    const before = db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE '%vous a cité%'", w.ids.stu2).n;
    assert.deepEqual((await send(a, group, `Salut @${u.first_name} ${u.last_name}, tu viens ?`)).mentions, [w.ids.stu2]);
    assert.deepEqual((await send(a, group, `Salut @${u.first_name} ${u.last_name}xyz`)).mentions, []);
    assert.deepEqual((await send(a, group, 'Rappel @tous')).mentions, [w.ids.stu2]);
    assert.deepEqual((await send(a, direct, 'Rappel @tous')).mentions, []);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE '%vous a cité%'", w.ids.stu2).n, before + 2);
  });
});

describe('Modifier et transférer', () => {
  test('modifier : son message, dans l’heure, signalé comme modifié', async () => {
    const m = await send(a, group, 'fote');
    assert.equal((await b.patch(`/api/chat/messages/${m.id}`, { body: 'piraté' })).status, 403);
    assert.equal((await c.patch(`/api/chat/messages/${m.id}`, { body: 'piraté' })).status, 404);
    const r = await a.patch(`/api/chat/messages/${m.id}`, { body: 'faute' });
    assert.equal(r.json.body, 'faute'); assert.ok(r.json.edited_at);
    db.run('UPDATE messages SET created_at = ? WHERE id = ?', iso(-61 * 60_000), m.id);
    assert.equal((await a.patch(`/api/chat/messages/${m.id}`, { body: 'trop tard' })).status, 400);
    const gone = await send(a, group, 'x'); await a.del(`/api/chat/messages/${gone.id}`);
    assert.equal((await a.patch(`/api/chat/messages/${gone.id}`, { body: 'retour' })).status, 400);
  });
  test('transférer un texte et une pièce jointe : copie séparée, droits respectés, aucun doublon en cas de renvoi', async () => {
    const fd = new FormData(); fd.append('file', new Blob(['contenu du cours']), 'cours.txt'); fd.append('scope', 'chat');
    const up = (await a.req('POST', '/api/files', fd)).json;
    const m = await send(a, group, 'voici', { file_id: up.id });
    assert.equal(m.file_id, up.id);
    assert.equal((await c.post(`/api/chat/messages/${m.id}/forward`, { conversation_ids: [other], client_id: 'fwd-0001' })).status, 404);
    assert.equal((await a.post(`/api/chat/messages/${m.id}/forward`, { conversation_ids: [other, 99999], client_id: 'fwd-0001' })).status, 404);
    const r = await a.post(`/api/chat/messages/${m.id}/forward`, { conversation_ids: [other], client_id: 'fwd-0001' });
    assert.equal(r.status, 201); assert.equal(r.json[0].forwarded, true); assert.notEqual(r.json[0].file_id, up.id);
    const again = await a.post(`/api/chat/messages/${m.id}/forward`, { conversation_ids: [other], client_id: 'fwd-0001' });
    assert.equal(again.json[0].id, r.json[0].id);
    assert.equal((await c.get(`/api/files/${r.json[0].file_id}`)).text, 'contenu du cours');
    assert.equal((await c.get(`/api/files/${up.id}`)).status, 403);
    assert.equal((await a.patch(`/api/chat/messages/${r.json[0].id}`, { body: 'changé' })).status, 400);
  });
  test('rien de tout cela dans une conversation bloquée', async () => {
    const m = await send(a, other, 'avant blocage');
    await c.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: true });
    assert.equal((await a.patch(`/api/chat/messages/${m.id}`, { body: 'après' })).status, 403);
    assert.equal((await a.put(`/api/chat/messages/${m.id}/pin`, { pinned: true })).status, 403);
    assert.equal((await a.post(`/api/chat/messages/${m.id}/forward`, { conversation_ids: [other], client_id: 'fwd-0002' })).status, 403);
    assert.equal((await a.post(`/api/chat/conversations/${other}/scheduled`, { body: 'plus tard', send_at: iso(3600_000) })).status, 403);
    await c.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: false });
  });
});

describe('Messages programmés', () => {
  test('envoyé une seule fois à l’heure dite ; annulable ; privé', async () => {
    const r = await a.post(`/api/chat/conversations/${group}/scheduled`, { body: 'Bonne fête !', send_at: iso(3600_000) });
    assert.equal(r.status, 201);
    assert.deepEqual((await b.get(`/api/chat/conversations/${group}/scheduled`)).json, []);
    assert.equal((await b.del(`/api/chat/scheduled/${r.json.id}`)).status, 404);
    assert.equal(sendScheduled(), 0);
    assert.equal(sendScheduled(iso(3601_000)), 1);
    assert.equal(sendScheduled(iso(3601_000)), 0);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM messages WHERE body = 'Bonne fête !'").n, 1);
    const x = await a.post(`/api/chat/conversations/${group}/scheduled`, { body: 'annulé', send_at: iso(3600_000) });
    assert.equal((await a.del(`/api/chat/scheduled/${x.json.id}`)).status, 200);
    assert.equal(sendScheduled(iso(3601_000)), 0);
    assert.equal((await a.post(`/api/chat/conversations/${group}/scheduled`, { body: 'hier', send_at: iso(-1000) })).status, 400);
    assert.equal((await c.post(`/api/chat/conversations/${group}/scheduled`, { body: 'intrus', send_at: iso(3600_000) })).status, 404);
  });
  test('bloqué entre-temps : rien n’est envoyé, l’auteur est prévenu', async () => {
    await a.post(`/api/chat/conversations/${direct}/scheduled`, { body: 'jamais reçu', send_at: iso(3600_000) });
    await b.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: true });
    assert.equal(sendScheduled(iso(3601_000)), 0);
    await b.put(`/api/chat/blocks/${w.ids.stu1}`, { blocked: false });
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM messages WHERE body = 'jamais reçu'").n, 0);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Un message programmé%'", w.ids.stu1).n, 1);
  });
});

describe('Aperçu des liens', () => {
  test('le titre arrive après l’envoi, sans le retarder', async () => {
    const site = http.createServer((req, res) => {
      if (req.url === '/ancien') { res.writeHead(302, { location: '/page' }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<title>Secours</title><meta property="og:title" content="L&#39;examen &amp; le stage"><meta name=description content="Dates <b>utiles</b>">');
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/ancien`;
    const sb = await connect(b);
    const live = once(sb, 'message_updated');
    const m = await send(a, group, `À lire : ${url}.`);
    assert.equal(m.preview, null);
    const p = (await live).preview;
    assert.equal(p.title, 'L\'examen & le stage'); assert.equal(p.url, url); assert.equal(p.description, 'Dates <b>utiles</b>');
    site.close();
  });
  test('le réseau interne est hors d’atteinte', async () => {
    let touched = 0;
    const inside = http.createServer((_q, res) => { touched++; res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>Secret</title>'); });
    await new Promise<void>((r) => inside.listen(0, '127.0.0.1', r));
    const port = (inside.address() as AddressInfo).port;
    config.linkPreviews.allowPrivate = false;
    try {
      for (const u of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/']) {
        assert.equal(await ensurePreview(u), false, u);
        assert.equal(db.get<any>('SELECT title FROM link_previews WHERE url = ?', u)?.title ?? null, null, u);
      }
    } finally { config.linkPreviews.allowPrivate = true; inside.close(); }
    assert.equal(touched, 0);
    for (const ip of ['10.1.2.3', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '255.255.255.255', '::', 'fe80::1', 'fd00::1', '2002:7f00:1::', '2001::1', '64:ff9b::7f00:1']) assert.equal(isPublicIp(ip), false, ip);
    for (const ip of ['8.8.8.8', '172.15.0.1', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(isPublicIp(ip), true, ip);
  });
  test('lecture du texte : lien, ponctuation, marques invisibles', () => {
    assert.equal(firstLink('voir (https://uja.ci/a).'), 'https://uja.ci/a');
    assert.equal(firstLink('javascript:alert(1) ftp://x'), null);
    assert.equal(firstLink('https://user:pw@site.ci/'), null);
    assert.deepEqual(parsePage('<title> A\n B\u202E </title>'), { title: 'A B', description: null });
  });
});
