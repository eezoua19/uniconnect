// Historique de l'assistant : liste, recherche, reprise, renommage, épinglage, avis, export, suppression, isolation entre comptes.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { config } from '../src/config.ts';

let w: World; let s1: Client, s2: Client, teacher: Client;
before(async () => { w = await boot(); Object.assign(config.ai, { provider: 'none' }); s1 = await as(w, 'stu1'); s2 = await as(w, 'stu2'); teacher = await as(w, 'teacher'); });
after(() => w.close());

const ask = (c: Client, question: string, conversation_id?: number) => c.post('/api/assist/ask', { question, conversation_id });
let convA = 0, convB = 0, msgA = 0;

describe('historique des conversations', () => {
  test('chaque question est conservée ; une conversation se reprend avec son identifiant', async () => {
    const r1 = await ask(s1, 'Quand sont mes prochains examens ?'); convA = r1.json.conversation_id; msgA = r1.json.message.id;
    const r2 = await ask(s1, 'Et pour demain ?', convA);
    assert.equal(r2.json.conversation_id, convA);
    const r3 = await ask(s1, 'Comment déclarer un objet perdu ?'); convB = r3.json.conversation_id;
    assert.notEqual(convA, convB);
    const list = (await s1.get('/api/assist/conversations')).json;
    assert.deepEqual(list.map((c: any) => c.id).sort(), [convA, convB].sort());
    assert.equal(list.find((c: any) => c.id === convA).message_count, 4);
    const full = (await s1.get(`/api/assist/conversations/${convA}`)).json;
    assert.deepEqual(full.messages.map((m: any) => m.role), ['user', 'assistant', 'user', 'assistant']);
    assert.equal(full.messages[2].content, 'Et pour demain ?');
  });

  test('ordre : la plus récente d’abord ; une conversation épinglée passe devant', async () => {
    assert.equal((await s1.get('/api/assist/conversations')).json[0].id, convB, 'la dernière utilisée doit être en tête');
    assert.equal((await s1.patch(`/api/assist/conversations/${convA}`, { pinned: true })).status, 200);
    assert.equal((await s1.get('/api/assist/conversations')).json[0].id, convA);
    await s1.patch(`/api/assist/conversations/${convA}`, { pinned: false });
    await ask(s1, 'Un nouveau message', convA);     // l'activité remet convA en tête
    assert.equal((await s1.get('/api/assist/conversations')).json[0].id, convA);
  });

  test('recherche dans les titres ET dans le contenu des messages ; caractères spéciaux sans effet', async () => {
    const byTitle = (await s1.get('/api/assist/conversations?q=examens')).json;
    assert.deepEqual(byTitle.map((c: any) => c.id), [convA]);
    const byContent = (await s1.get('/api/assist/conversations?q=objet%20perdu')).json.map((c: any) => c.id);
    assert.ok(byContent.includes(convB));
    assert.deepEqual((await s1.get('/api/assist/conversations?q=zzzintrouvable')).json, []);
    for (const q of ['%', '_', "'; DROP TABLE assistant_conversations; --", '\\']) assert.equal((await s1.get(`/api/assist/conversations?q=${encodeURIComponent(q)}`)).status, 200, q);
    assert.ok(db.get('SELECT COUNT(*) AS n FROM assistant_conversations').n >= 2);
    assert.equal((await s1.get('/api/assist/conversations?q=%25')).json.length, 0, '« % » doit être cherché tel quel, pas comme joker');
  });

  test('renommer : titre nettoyé, longueur limitée, titre vide refusé', async () => {
    assert.equal((await s1.patch(`/api/assist/conversations/${convB}`, { title: 'Objets perdus — procédure' })).status, 200);
    assert.equal((await s1.get(`/api/assist/conversations/${convB}`)).json.title, 'Objets perdus — procédure');
    assert.equal((await s1.patch(`/api/assist/conversations/${convB}`, { title: '' })).status, 422);
    assert.equal((await s1.patch(`/api/assist/conversations/${convB}`, { title: 'x'.repeat(81) })).status, 422);
  });
});

describe('avis et export', () => {
  test('avis utile / pas utile / retiré sur une réponse de l’assistant', async () => {
    assert.equal((await s1.post(`/api/assist/messages/${msgA}/feedback`, { value: 1 })).status, 200);
    assert.equal((await s1.get(`/api/assist/conversations/${convA}`)).json.messages.find((m: any) => m.id === msgA).feedback, 1);
    await s1.post(`/api/assist/messages/${msgA}/feedback`, { value: -1 });
    assert.equal(db.get('SELECT feedback FROM assistant_messages WHERE id = ?', msgA).feedback, -1);
    await s1.post(`/api/assist/messages/${msgA}/feedback`, { value: 0 });
    assert.equal(db.get('SELECT feedback FROM assistant_messages WHERE id = ?', msgA).feedback, null);
    assert.equal((await s1.post(`/api/assist/messages/${msgA}/feedback`, { value: 5 })).status, 422);
  });
  test('export texte : contient les échanges, en téléchargement', async () => {
    const r = await fetch(`${w.base}/api/assist/conversations/${convA}/export`, { headers: { cookie: s1.cookie } });
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type')!, /text\/plain/); assert.match(r.headers.get('content-disposition')!, /attachment/);
    const t = await r.text(); assert.match(t, /Moi :/); assert.match(t, /Quand sont mes prochains examens/); assert.match(t, /Uni :/);
  });
});

describe('isolation entre comptes et suppression', () => {
  test('un autre compte ne voit, ne lit, ne modifie, n’exporte et ne note rien', async () => {
    assert.deepEqual((await s2.get('/api/assist/conversations')).json, []);
    assert.equal((await s2.get(`/api/assist/conversations/${convA}`)).status, 404);
    assert.equal((await s2.patch(`/api/assist/conversations/${convA}`, { title: 'piraté' })).status, 404);
    assert.equal((await fetch(`${w.base}/api/assist/conversations/${convA}/export`, { headers: { cookie: s2.cookie } })).status, 404);
    assert.equal((await s2.post(`/api/assist/messages/${msgA}/feedback`, { value: 1 })).status, 404);
    assert.equal((await ask(s2, 'Bonjour', convA)).status, 404, 'on ne peut pas écrire dans la conversation d’un autre');
    await s2.del(`/api/assist/conversations/${convA}`);
    assert.equal((await s1.get(`/api/assist/conversations/${convA}`)).status, 200, 'la suppression par un autre compte ne doit rien effacer');
    assert.equal(db.get('SELECT title FROM assistant_conversations WHERE id = ?', convA).title.includes('piraté'), false);
  });
  test('suppression d’une conversation, puis de tout l’historique (sans toucher aux autres comptes)', async () => {
    await ask(s2, 'Question de stu2');
    assert.equal((await s1.del(`/api/assist/conversations/${convB}`)).status, 200);
    assert.equal((await s1.get(`/api/assist/conversations/${convB}`)).status, 404);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM assistant_messages WHERE conversation_id = ?', convB).n, 0, 'messages orphelins');
    const all = await s1.del('/api/assist/conversations');
    assert.equal(all.json.deleted, 1);
    assert.deepEqual((await s1.get('/api/assist/conversations')).json, []);
    assert.equal((await s2.get('/api/assist/conversations')).json.length, 1, 'l’historique d’un autre compte a été effacé');
  });
  test('l’accès exige la permission de l’assistant et une session', async () => {
    assert.equal((await w.client().get('/api/assist/conversations')).status, 401);
    assert.equal((await teacher.get('/api/assist/conversations')).status, 200);
  });
});
