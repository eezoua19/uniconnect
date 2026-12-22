import './env.ts';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { resetGameRooms, TIMINGS, LIMITS } from '../src/lib/gameRooms.ts';

let w: World; let a: Client, b: Client, c: Client;
const sockets: Socket[] = [];
before(async () => { w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2'); c = await as(w, 'stu3'); TIMINGS.minSeconds = 1; TIMINGS.revealMs = 150; TIMINGS.dropMs = 300; });
after(async () => { sockets.forEach((s) => s.close()); await w.close(); });
beforeEach(async () => { sockets.splice(0).forEach((s) => s.close()); await new Promise((r) => setTimeout(r, 80)); resetGameRooms(); });   // chaque test repart sans connexion ouverte d'un test précédent

const connect = (client: Client): Promise<Socket> => new Promise((resolve, reject) => {
  const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
  sockets.push(s); s.on('game:state', (st) => { (s as any).last = st; }); s.on('connect', () => resolve(s)); s.on('connect_error', reject);
});
const call = (s: Socket, ev: string, p: any = {}) => new Promise<any>((res) => s.emit(ev, p, res));
/** Attend un état qui répond au test (les états arrivent dans l'ordre). */
const until = (s: Socket, test: (st: any) => boolean, ms = 4000) => new Promise<any>((res, rej) => {
  const t = setTimeout(() => { s.off('game:state', f); rej(new Error('délai dépassé')); }, ms);
  const f = (st: any) => { if (test(st)) { clearTimeout(t); s.off('game:state', f); res(st); } };
  const last = (s as any).last;   // l'état est parfois arrivé avant qu'on se mette à l'attendre
  if (last && test(last)) { clearTimeout(t); return res(last); }
  s.on('game:state', f);
});
/** La bonne réponse d'une question, lue dans la base : le test joue comme le ferait un étudiant qui la connaît. */
const truth = (qtext: string) => {
  const rows = db.all<any>("SELECT kind, payload FROM game_items WHERE kind IN ('qcm','vf')").map((r: any) => ({ kind: r.kind, p: JSON.parse(r.payload) }));
  const m = rows.find((r) => r.p.q === qtext)!;
  return m.kind === 'vf' ? (m.p.answer ? 0 : 1) : null;
};
const rightIndex = (st: any) => {
  const t = truth(st.question.q);
  if (t !== null) return t;
  const row = db.all<any>("SELECT payload FROM game_items WHERE kind = 'qcm'").map((r: any) => JSON.parse(r.payload)).find((p: any) => p.q === st.question.q);
  return st.question.choices.indexOf(row.choices[row.answer]);
};

describe('Duel et salon de quiz', () => {
  test('un duel complet : code, lobby, questions, bonnes réponses rapides, vainqueur et scores enregistrés', async () => {
    const sa = await connect(a), sb = await connect(b);
    const made = await call(sa, 'game:create', { mode: 'duel', subject: 'Réseaux', count: 3, seconds: 5 });
    assert.equal(made.ok, true); assert.match(made.state.code, /^[A-HJ-NP-Z2-9]{5}$/);
    assert.equal(made.state.phase, 'lobby'); assert.equal(made.state.total, 3);
    const code = made.state.code;
    assert.match((await call(sb, 'game:join', { code: 'ZZZZZ' })).error, /Code inconnu/);
    assert.equal((await call(sa, 'game:start', { code })).ok, false);                       // seul : il faut deux joueurs
    const joined = await call(sb, 'game:join', { code: code.toLowerCase() });                // le code ne dépend pas de la casse
    assert.equal(joined.ok, true); assert.equal(joined.state.players.length, 2);
    assert.match((await call(await connect(c), 'game:join', { code })).error, /complet/);    // un troisième ne rentre pas dans un duel
    assert.match((await call(sb, 'game:start', { code })).error, /organisateur/);

    const finalA = until(sa, (s) => s.phase === 'done', 12000);
    await call(sa, 'game:start', { code });
    for (let i = 1; i <= 3; i++) {
      const qa = await until(sa, (s) => s.phase === 'question' && s.index === i);
      assert.ok(!('answer' in qa.question), 'la bonne réponse n’est jamais envoyée avant la révélation');
      const good = rightIndex(qa);
      assert.equal((await call(sa, 'game:answer', { code, choice: good })).ok, true);        // A répond juste, tout de suite
      assert.equal((await call(sa, 'game:answer', { code, choice: good })).ok, false);       // une seule réponse par question
      const wrong = (good + 1) % qa.question.choices.length;
      const rev = until(sa, (s) => s.phase === 'reveal' && s.index === i);
      assert.equal((await call(sb, 'game:answer', { code, choice: wrong })).ok, true);       // B répond faux
      const r = await rev;
      assert.equal(r.reveal.answer, good);
      assert.equal(r.reveal.results.find((x: any) => x.id === w.ids.stu1).correct, true);
      assert.ok(r.reveal.results.find((x: any) => x.id === w.ids.stu1).gained >= 500);
      assert.equal(r.reveal.results.find((x: any) => x.id === w.ids.stu2).gained, 0);
    }
    const end = await finalA;
    assert.deepEqual(end.ranking.map((p: any) => [p.id, p.rank]), [[w.ids.stu1, 1], [w.ids.stu2, 2]]);
    assert.ok(end.ranking[0].score >= 1500 && end.ranking[1].score === 0);
    const rows = db.all<any>("SELECT user_id, rank, players, multiplayer, game FROM game_scores WHERE multiplayer = 1 ORDER BY rank");
    assert.deepEqual(rows.map((r) => [r.user_id, r.rank, r.players, r.game]), [[w.ids.stu1, 1, 2, 'duel'], [w.ids.stu2, 2, 2, 'duel']]);
    assert.equal((await a.get('/api/games/me')).json.wins >= 1, true);
  });

  test('une question sans réponse arrive à échéance seule ; réponse hors délai refusée ; choix invalide refusé', async () => {
    const sa = await connect(a), sb = await connect(b);
    const { state } = await call(sa, 'game:create', { mode: 'salon', subject: 'Réseaux', count: 3, seconds: 1 });
    await call(sb, 'game:join', { code: state.code });
    const q1 = until(sa, (s) => s.phase === 'question' && s.index === 1);
    await call(sa, 'game:start', { code: state.code });
    const q = await q1;
    assert.match((await call(sa, 'game:answer', { code: state.code, choice: 99 })).error, /invalide/);
    assert.match((await call(sa, 'game:answer', { code: state.code, choice: 'a' })).error, /invalide/);
    const rev = await until(sa, (s) => s.phase === 'reveal' && s.index === 1);   // personne n'a répondu : le temps l'a décidé
    assert.ok(rev.reveal.results.every((r: any) => r.choice === null && r.gained === 0));
    assert.match((await call(sa, 'game:answer', { code: state.code, choice: 0 })).error, /Pas de question en cours/);
    assert.ok(q.deadline > q.serverNow);
  });

  test('salon : un étranger à la partie n’a aucun accès ; un départ en cours de partie sort le joueur du classement', async () => {
    const host = await connect(a);
    const { state } = await call(host, 'game:create', { mode: 'salon', subject: 'Informatique', count: 3, seconds: 2 });
    const code = state.code;
    const outsider = await connect(c);
    assert.equal((await call(outsider, 'game:state', { code })).ok, false);               // pas dans la partie : pas d'état
    assert.equal((await call(outsider, 'game:answer', { code, choice: 0 })).ok, false);
    assert.equal((await call(outsider, 'game:start', { code })).ok, false);
    const sb = await connect(b); await call(sb, 'game:join', { code });
    await call(outsider, 'game:join', { code });
    const doneB = until(sb, (s) => s.phase === 'done', 15000);
    await call(host, 'game:start', { code });
    await until(sb, (s) => s.phase === 'question' && s.index === 1);
    await call(outsider, 'game:leave', { code });                                         // un joueur part en cours de partie
    const st = await until(sb, (s) => s.players.length >= 2);
    assert.equal(st.phase === 'question' || st.phase === 'reveal', true);
    // plus personne ne répond : les questions s'enchaînent seules jusqu'au classement
    const end = await doneB;
    assert.equal(end.ranking.length, 2);
    assert.ok(end.ranking.every((p: any) => p.rank >= 1));
  });

  test('duel : l’abandon donne la victoire à l’autre, même s’il avait moins de points', async () => {
    const sa = await connect(a), sb = await connect(b);
    const { state } = await call(sa, 'game:create', { mode: 'duel', subject: 'Réseaux', count: 3, seconds: 5 });
    await call(sb, 'game:join', { code: state.code });
    await call(sa, 'game:start', { code: state.code });
    await until(sb, (s) => s.phase === 'question' && s.index === 1);
    const end = until(sb, (s) => s.phase === 'done');
    await call(sa, 'game:leave', { code: state.code });
    const r = await end;
    assert.equal(r.forfeit, w.ids.stu1);
    assert.deepEqual(r.ranking.map((p: any) => [p.id, p.rank]).sort(), [[w.ids.stu1, 2], [w.ids.stu2, 1]].sort());
  });

  test('une coupure : on peut revenir dans la partie avec le même code', async () => {
    const sa = await connect(a); let sb = await connect(b);
    const { state } = await call(sa, 'game:create', { mode: 'salon', subject: 'Réseaux', count: 3, seconds: 5 });
    await call(sb, 'game:join', { code: state.code });
    await call(sa, 'game:start', { code: state.code });
    await until(sa, (s) => s.phase === 'question');
    sb.close();
    await until(sa, (s) => s.players.some((p: any) => p.id === w.ids.stu2 && !p.connected));
    sb = await connect(b);
    const back = await call(sb, 'game:join', { code: state.code });
    assert.equal(back.ok, true); assert.equal(back.state.phase === 'question' || back.state.phase === 'reveal', true);
    await until(sa, (s) => s.players.every((p: any) => p.connected));
  });

  test('un salon plein refuse le joueur suivant (la limite réelle est de dix)', async () => {
    assert.equal(LIMITS.salon, 10); assert.equal(LIMITS.duel, 2);
    const host = await connect(a), s2 = await connect(b), s3 = await connect(c);
    const { state } = await call(host, 'game:create', { mode: 'salon', subject: 'Réseaux', max: 2 });
    assert.equal(state.capacity, 2);
    assert.equal((await call(s2, 'game:join', { code: state.code })).ok, true);
    assert.match((await call(s3, 'game:join', { code: state.code })).error, /complet/);
  });

  test('salon sans limite de joueurs : tout le monde peut entrer ; valeurs absurdes refusées ; le duel reste à deux', async () => {
    const host = await connect(a), s2 = await connect(b), s3 = await connect(c);
    const bad = await call(host, 'game:create', { mode: 'salon', subject: 'Réseaux', max: 1 });
    assert.match(bad.error, /invalide/);
    const { state } = await call(host, 'game:create', { mode: 'salon', subject: 'Réseaux', max: 'illimite' });
    assert.equal(state.capacity, null);
    assert.equal((await call(s2, 'game:join', { code: state.code })).ok, true);
    assert.equal((await call(s3, 'game:join', { code: state.code })).ok, true);
    const d = await call(await connect(await as(w, 'teacher')), 'game:create', { mode: 'duel', subject: 'Réseaux', max: 'illimite' });
    assert.equal(d.state.capacity, 2);
  });

  test('matière sans assez de questions refusée ; on ne peut pas être dans deux parties à la fois', async () => {
    const sa = await connect(a);
    assert.match((await call(sa, 'game:create', { mode: 'duel', subject: 'Inexistante' })).error, /Pas assez de questions/);
    const first = await call(sa, 'game:create', { mode: 'salon', subject: 'Réseaux' });
    const sb = await connect(b);
    await call(sb, 'game:join', { code: first.state.code });
    await call(sa, 'game:start', { code: first.state.code });
    assert.match((await call(sa, 'game:create', { mode: 'salon', subject: 'Réseaux' })).error, /déjà dans une partie/);
  });

  test('hôte qui quitte le lobby : le salon passe à un autre joueur, le duel est fermé', async () => {
    const sa = await connect(a), sb = await connect(b);
    const salon = await call(sa, 'game:create', { mode: 'salon', subject: 'Réseaux' });
    await call(sb, 'game:join', { code: salon.state.code });
    const next = until(sb, (s) => s.hostId === w.ids.stu2);
    await call(sa, 'game:leave', { code: salon.state.code });
    assert.equal((await next).players.length, 1);
    const sc = await connect(c);
    const duel = await call(sc, 'game:create', { mode: 'duel', subject: 'Réseaux' });
    await call(sa, 'game:join', { code: duel.state.code });
    const closed = new Promise<any>((r) => sa.once('game:closed', r));
    await call(sc, 'game:leave', { code: duel.state.code });
    assert.match((await closed).reason, /organisateur/);
    assert.equal((await call(sb, 'game:join', { code: duel.state.code })).ok, false);
  });

  test('un compte sans la permission jeux ne peut pas jouer', async () => {
    db.run("INSERT INTO user_permissions(user_id, permission_id, effect) SELECT ?, id, 'deny' FROM permissions WHERE code = 'games.play'", w.ids.stu3);
    const sc = await connect(await as(w, 'stu3'));
    assert.match((await call(sc, 'game:create', { mode: 'duel', subject: 'Réseaux' })).error, /pas activés/);
    assert.equal((await (await as(w, 'stu3')).get('/api/games/subjects')).status, 403);
    db.run('DELETE FROM user_permissions WHERE user_id = ?', w.ids.stu3);
  });
});
