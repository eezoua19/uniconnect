import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { norm, puzzleOk, shuffleQcm, shuffle, validatePayload, payloadSchemas } from '../src/lib/gameItems.ts';
import { playStreak } from '../src/modules/games.ts';
import { rank } from '../src/lib/gameRooms.ts';
import { STARTER } from '../src/lib/gamesStarter.ts';

let w: World; let stu: Client, stu2: Client, prof: Client;
before(async () => { w = await boot(); stu = await as(w, 'stu1'); stu2 = await as(w, 'stu2'); prof = await as(w, 'teacher'); });
after(async () => { await w.close(); });

describe('Contenu de départ', () => {
  test('tout le contenu de départ respecte son format, et chaque question a sa bonne réponse', () => {
    for (const it of STARTER) assert.doesNotThrow(() => validatePayload(it.kind, it.payload), `${it.kind} ${it.subject}`);
    const qcm = STARTER.filter((s) => s.kind === 'qcm');
    assert.ok(qcm.length >= 30);
    // deux questions ne partagent pas le même énoncé
    const all = STARTER.filter((s) => s.kind === 'qcm' || s.kind === 'vf').map((s) => s.payload.q);
    assert.equal(new Set(all).size, all.length);
    // les termes tiennent dans une grille : lettres seulement, 24 au plus
    for (const t of STARTER.filter((s) => s.kind === 'term')) assert.match(norm(t.payload.term), /^[a-z' -]+$/);
  });
});

describe('Aides', () => {
  test('mélanger les choix garde la bonne réponse', () => {
    const p = { q: 'x', choices: ['a', 'b', 'c', 'd'], answer: 2 };
    for (let i = 0; i < 50; i++) { const s = shuffleQcm(p); assert.equal(s.choices[s.answer], 'c'); assert.deepEqual([...s.choices].sort(), ['a', 'b', 'c', 'd']); }
  });
  test('shuffle ne perd ni ne duplique d’élément', () => { assert.deepEqual([...shuffle([1, 2, 3, 4, 5])].sort(), [1, 2, 3, 4, 5]); });
  test('une énigme accepte sans tenir compte des accents, des majuscules ni des espaces', () => {
    assert.equal(norm('  Été  Chaud '), 'ete chaud');
    assert.ok(puzzleOk({ answers: ['1101'] }, ' 1101 ')); assert.ok(!puzzleOk({ answers: ['1101'] }, '')); assert.ok(!puzzleOk({ answers: ['7'] }, '8'));
  });
  test('validation : choix identiques, réponse hors liste, étapes trop peu nombreuses refusés', () => {
    assert.throws(() => payloadSchemas.qcm.parse({ q: 'q', choices: ['a', 'A'], answer: 0 }));
    assert.throws(() => payloadSchemas.qcm.parse({ q: 'q', choices: ['a', 'b'], answer: 2 }));
    assert.throws(() => payloadSchemas.order.parse({ title: 't', steps: ['a', 'b'] }));
    assert.throws(() => payloadSchemas.term.parse({ term: 'a1', clue: 'c' }));
  });
  test('série de jours de jeu', () => {
    assert.equal(playStreak([], '2026-12-20'), 0);
    assert.equal(playStreak(['2026-12-20', '2026-12-19', '2026-12-18'], '2026-12-20'), 3);
    assert.equal(playStreak(['2026-12-19', '2026-12-18'], '2026-12-20'), 2);   // pas encore joué aujourd'hui : la série tient
    assert.equal(playStreak(['2026-12-17'], '2026-12-20'), 0);
    assert.equal(playStreak(['2026-12-20', '2026-12-18'], '2026-12-20'), 1);   // un jour manquant coupe
  });
  test('classement à la compétition : égalités et place suivante sautée', () => {
    const r = rank([{ id: 1, name: 'A', score: 500 }, { id: 2, name: 'B', score: 900 }, { id: 3, name: 'C', score: 500 }, { id: 4, name: 'D', score: 500 }, { id: 5, name: 'E', score: 100 }]);
    assert.deepEqual(r.map((x) => [x.id, x.rank]), [[2, 1], [1, 2], [3, 2], [4, 2], [5, 5]]);
  });
});

describe('API des jeux', () => {
  test('il faut être connecté ; un étudiant a accès', async () => {
    assert.equal((await w.client().get('/api/games/subjects')).status, 401);
    assert.equal((await stu.get('/api/games/subjects')).status, 200);
  });
  test('matières, tirage de questions mélangées et cohérentes', async () => {
    const subs = (await stu.get('/api/games/subjects?kinds=qcm,vf')).json;
    assert.ok(subs.length >= 5 && subs.every((s: any) => s.n > 0));
    const r = await stu.get('/api/games/items?kinds=qcm&subject=' + encodeURIComponent('Réseaux') + '&limit=5');
    assert.equal(r.status, 200); assert.equal(r.json.length, 5);
    for (const it of r.json) { assert.equal(it.subject, 'Réseaux'); assert.ok(it.payload.answer >= 0 && it.payload.answer < it.payload.choices.length); }
    assert.equal((await stu.get('/api/games/items?kinds=nimporte')).status, 422);
  });
  test('cartes mémoire : une carte ratée revient avant une carte sue, une carte sue s’espace', async () => {
    const first = (await stu.get('/api/games/cards?subject=' + encodeURIComponent('Informatique') + '&limit=3')).json;
    assert.equal(first.cards.length, 3);
    const [a, b] = first.cards;
    assert.equal((await stu.post(`/api/games/cards/${a.id}`, { known: true })).json.box, 1);
    const known = (await stu.post(`/api/games/cards/${a.id}`, { known: true })).json;
    assert.equal(known.box, 2); assert.ok(Date.parse(known.due_at) > Date.now() + 3_600_000);   // plus d'une heure
    assert.equal((await stu.post(`/api/games/cards/${b.id}`, { known: false })).json.box, 1);
    const ids = (await stu.get('/api/games/cards?subject=' + encodeURIComponent('Informatique') + '&limit=40')).json.cards.map((c: any) => c.id);
    assert.ok(!ids.includes(a.id), 'la carte sue est espacée');
    assert.equal((await stu.post('/api/games/cards/999999', { known: true })).status, 404);
  });
  test('scores solo : bornes vérifiées, progression, badges ; jamais dans le classement', async () => {
    assert.equal((await stu.post('/api/games/scores', { game: 'quiz', score: 11, max_score: 10 })).status, 422);
    assert.equal((await stu.post('/api/games/scores', { game: 'duel', score: 5, max_score: 10 })).status, 422);   // un duel ne se déclare pas
    assert.equal((await stu.post('/api/games/scores', { game: 'inconnu', score: 5, max_score: 10 })).status, 422);
    const r = await stu.post('/api/games/scores', { game: 'quiz', subject: 'Réseaux', score: 8, max_score: 10, duration_ms: 42000 });
    assert.equal(r.status, 201); assert.equal(r.json.games, 1); assert.equal(r.json.xp, 8); assert.equal(r.json.streak, 1);
    assert.equal(r.json.badges.find((b: any) => b.code === 'first').earned, true);
    assert.equal(r.json.badges.find((b: any) => b.code === 'champion').earned, false);
    assert.equal((await stu2.get('/api/games/me')).json.games, 0, 'chacun voit sa propre progression');
    assert.deepEqual((await stu.get('/api/games/leaderboard?period=all')).json, []);
  });
  test('classement : seules les parties à plusieurs comptent, nom abrégé, soi-même repéré', async () => {
    db.run("INSERT INTO game_scores(user_id, game, score, max_score, multiplayer, rank, players) VALUES (?,?,?,?,1,1,2), (?,?,?,?,1,2,2)", w.ids.stu1, 'duel', 7000, 10000, w.ids.stu2, 'duel', 3000, 10000);
    const lb = (await stu.get('/api/games/leaderboard?period=all')).json;
    assert.equal(lb.length, 2); assert.equal(lb[0].rank, 1); assert.equal(lb[0].me, true); assert.equal(lb[0].points, 7000); assert.equal(lb[0].wins, 1);
    assert.match(lb[1].name, /^\S+ \S\.$/);
    assert.equal((await stu.get('/api/games/me')).json.badges.find((b: any) => b.code === 'champion').earned, true);
    assert.equal((await stu.get('/api/games/leaderboard?period=month')).status, 422);
  });
});

describe('Créer des contenus', () => {
  const good = { kind: 'qcm', subject: 'Algorithmique', level: 2, payload: { q: 'Quelle est la complexité d’un tri fusion ?', choices: ['O(n log n)', 'O(n)', 'O(n²)'], answer: 0 }, explanation: 'Diviser pour régner.' };
  test('un étudiant ne peut pas créer', async () => {
    assert.equal((await stu.post('/api/games/items', good)).status, 403);
    assert.equal((await stu.get('/api/games/mine')).status, 403);
  });
  test('un enseignant crée, retrouve et retire son contenu ; les autres le voient en jeu', async () => {
    const bad = await prof.post('/api/games/items', { ...good, payload: { ...good.payload, answer: 7 } });
    assert.equal(bad.status, 422);
    const ok = await prof.post('/api/games/items', good);
    assert.equal(ok.status, 201); const id = ok.json.id;
    assert.equal((await prof.get('/api/games/mine')).json.some((i: any) => i.id === id), true);
    assert.ok((await stu.get('/api/games/subjects?kinds=qcm')).json.some((s: any) => s.subject === 'Algorithmique'));
    assert.equal((await stu.del(`/api/games/items/${id}`)).status, 403);
    assert.equal((await prof.del(`/api/games/items/${id}`)).status, 200);
    assert.equal((await prof.del(`/api/games/items/${id}`)).status, 404);
    assert.ok(!(await stu.get('/api/games/subjects?kinds=qcm')).json.some((s: any) => s.subject === 'Algorithmique'));
  });
  test('un enseignant ne retire pas le contenu de départ', async () => {
    const starter = db.get<any>('SELECT id FROM game_items WHERE starter = 1 LIMIT 1');
    assert.equal((await prof.del(`/api/games/items/${starter.id}`)).status, 403);
  });
});
