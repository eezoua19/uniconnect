import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, iso, H, type World, type Client } from './helpers.ts';
import { rankTeams, type TeamScore } from '../src/lib/teams.ts';
import { tickTournaments } from '../src/modules/tournaments.ts';

let w: World; let s1: Client, s2: Client, s3: Client, prof: Client, prof2: Client;
before(async () => { w = await boot(); s1 = await as(w, 'stu1'); s2 = await as(w, 'stu2'); s3 = await as(w, 'stu3'); prof = await as(w, 'teacher'); prof2 = await as(w, 'teacher2'); });
after(async () => { await w.close(); });

const body = (extra: object = {}) => ({ title: 'Coupe des filières', subject: null, questions: 3, seconds: 20, rounds: 2, counted: 5, starts_at: iso(), ends_at: iso(24 * H), ...extra });
const create = async (extra: object = {}) => { const r = await prof.post('/api/tournaments', body(extra)); assert.equal(r.status, 201, r.text); return r.json.id as number; };
/** La bonne réponse, lue dans la base (l'API ne la donne jamais avant la révélation). */
const right = (tid: number, user: string, index: number) => JSON.parse(db.get<any>("SELECT questions FROM tournament_runs WHERE tournament_id = ? AND user_id = ? AND phase != 'done'", tid, w.ids[user]).questions)[index - 1].answer as number;
async function playRound(c: Client, user: string, tid: number, good: number) {
  let v = (await c.post(`/api/tournaments/${tid}/play`)).json;
  while (v.phase !== 'done') {
    const a = right(tid, user, v.index);
    const choice = v.index <= good ? a : (a + 1) % v.question.choices.length;
    const r = await c.post(`/api/tournaments/${tid}/answer`, { round: v.round, index: v.index, choice });
    assert.equal(r.status, 200, r.text); assert.equal(r.json.reveal.answer, a);
    v = (await c.post(`/api/tournaments/${tid}/next`, { round: v.round, index: v.index })).json;
  }
  return v.score as number;
}

describe('Classement par équipe', () => {
  const row = (user_id: number, points: number, program_id: number, level_id: number): TeamScore => ({ user_id, points, program_id, level_id, program_code: `P${program_id}`, program_name: `Prog ${program_id}`, level_code: `L${level_id}` });
  test('seuls les meilleurs scores comptent : le nombre ne suffit pas à gagner', () => {
    const rows = [...Array.from({ length: 10 }, (_, i) => row(i, 100, 1, 1)), row(20, 300, 2, 1), row(21, 200, 2, 3)];
    assert.deepEqual(rankTeams(rows, 'program', 2).map((t) => [t.code, t.points, t.players, t.rank]), [['P2', 500, 2, 1], ['P1', 200, 10, 2]]);
    assert.deepEqual(rankTeams(rows, 'promo', 2).map((t) => [t.code, t.points, t.rank]), [['L1 P2', 300, 1], ['L1 P1', 200, 2], ['L3 P2', 200, 2]]);
  });
});

describe('Créer un tournoi', () => {
  test('réservé aux enseignants et à l’administration ; valeurs incohérentes refusées', async () => {
    assert.equal((await s1.post('/api/tournaments', body())).status, 403);
    assert.equal((await s1.get('/api/tournaments/programs')).status, 403);
    for (const bad of [{ ends_at: iso(-H) }, { ends_at: iso(100 * 24 * H) }, { program_ids: [w.ids.prog] }, { program_ids: [w.ids.prog, 9999] }, { subject: 'Inexistante' }]) {
      assert.equal((await prof.post('/api/tournaments', body(bad))).status, 400, JSON.stringify(bad));
    }
    assert.equal((await prof.post('/api/tournaments', body({ rounds: 9 }))).status, 422);
  });
  test('un autre enseignant ne peut pas l’annuler ; annulé, il disparaît', async () => {
    const t = await create();
    assert.equal((await prof2.del(`/api/tournaments/${t}`)).status, 403);
    assert.equal((await s1.del(`/api/tournaments/${t}`)).status, 403);
    assert.equal((await prof.del(`/api/tournaments/${t}`)).status, 200);
    assert.equal((await s1.get(`/api/tournaments/${t}`)).status, 404);
    assert.equal((await s1.post(`/api/tournaments/${t}/play`)).status, 404);
  });
});

describe('Jouer', () => {
  test('deux filières s’affrontent : manches limitées, classements par filière, promo et joueur', async () => {
    const t = await create();
    const first = await s1.post(`/api/tournaments/${t}/play`);
    assert.equal(first.status, 201); assert.equal(first.json.phase, 'question');
    assert.ok(!('reveal' in first.json) && !JSON.stringify(first.json).includes('answer'), 'la bonne réponse n’est pas envoyée avant la révélation');
    const a = await playRound(s1, 'stu1', t, 3);   // reprend la manche ouverte
    assert.ok(a > 2900 && a <= 3000, `réponses justes et rapides : ${a}`);
    const a2 = await playRound(s1, 'stu1', t, 0);
    assert.equal(a2, 0);
    assert.match((await s1.post(`/api/tournaments/${t}/play`)).json.error.message, /toutes vos manches/);
    const b = await playRound(s2, 'stu2', t, 1);
    const c = await playRound(s3, 'stu3', t, 2);

    const d = (await s3.get(`/api/tournaments/${t}`)).json;
    assert.deepEqual(d.by_program.map((x: any) => [x.code, x.points, x.players, x.rank, x.mine]), [['GL', a + b, 2, 1, false], ['SIR', c, 1, 2, true]]);
    assert.deepEqual(d.by_promo.map((x: any) => [x.code, x.points]), [['L2 GL', a + b], ['L3 SIR', c]]);
    assert.deepEqual(d.by_player.map((x: any) => [x.user_id, x.points, x.me]), [[w.ids.stu1, a, false], [w.ids.stu3, c, true], [w.ids.stu2, b, false]]);
    assert.match(d.by_player[0].name, /^\S+ \S\.$/);
    const mine = (await s1.get('/api/tournaments')).json.find((x: any) => x.id === t);
    assert.deepEqual([mine.status, mine.players, mine.leaders, mine.mine], ['open', 3, ['GL'], { started: 2, points: a }]);
    // les manches nourrissent la progression personnelle, pas le classement des parties en direct
    assert.equal((await s1.get('/api/games/me')).json.games, 2);
    assert.deepEqual((await s1.get('/api/games/leaderboard?period=all')).json, []);
  });

  test('les questions d’une manche ne reviennent pas à la suivante', async () => {
    const t = await create();
    await playRound(s1, 'stu1', t, 1); await playRound(s1, 'stu1', t, 1);
    const ids = db.all<any>('SELECT questions FROM tournament_runs WHERE tournament_id = ?', t).flatMap((r: any) => JSON.parse(r.questions).map((q: any) => q.id));
    assert.equal(new Set(ids).size, 6);
  });

  test('une seule réponse par question ; hors délai, elle ne rapporte rien ; recharger ne remet pas le chronomètre à zéro', async () => {
    const t = await create();
    const play = () => s1.post(`/api/tournaments/${t}/play`);
    const answer = (index: number, choice: number | null) => s1.post(`/api/tournaments/${t}/answer`, { round: 1, index, choice });
    await play();
    assert.equal((await answer(1, 99)).status, 400);
    assert.equal((await s1.post(`/api/tournaments/${t}/next`, { round: 1, index: 1 })).status, 409, 'on ne saute pas une question');
    assert.equal((await answer(1, right(t, 'stu1', 1))).status, 200);
    assert.equal((await answer(1, right(t, 'stu1', 1))).status, 409);
    const score = (await s1.post(`/api/tournaments/${t}/next`, { round: 1, index: 1 })).json.score;
    db.run('UPDATE tournament_runs SET deadline = deadline - 5000 WHERE tournament_id = ?', t);
    assert.ok((await play()).json.remaining_ms <= 15_000);
    db.run('UPDATE tournament_runs SET deadline = ? WHERE tournament_id = ?', Date.now() - 5000, t);
    const late = (await answer(2, right(t, 'stu1', 2))).json;
    assert.equal(late.reveal.choice, null); assert.equal(late.reveal.gained, 0); assert.equal(late.score, score);
    await s1.post(`/api/tournaments/${t}/next`, { round: 1, index: 2 });
    db.run('UPDATE tournament_runs SET deadline = ? WHERE tournament_id = ?', Date.now() - 5000, t);
    const back = (await play()).json;   // page fermée pendant la question : comptée sans réponse au retour
    assert.equal(back.phase, 'reveal'); assert.equal(back.score, score);
  });

  test('filières invitées seulement ; un enseignant regarde mais ne joue pas ; rien avant le début ni après la fin', async () => {
    const other = db.run("INSERT INTO programs(department_id, code, name) VALUES (?, 'DR', 'Droit')", w.ids.dep).id;
    const t = await create({ program_ids: [w.ids.prog, other] });
    assert.equal((await s3.post(`/api/tournaments/${t}/play`)).status, 403);
    assert.match((await s3.get(`/api/tournaments/${t}`)).json.blocked, /autres filières/);
    assert.equal((await s1.get(`/api/tournaments/${t}`)).json.blocked, null);
    assert.equal((await prof.post(`/api/tournaments/${t}/play`)).status, 403);
    assert.equal((await prof.get(`/api/tournaments/${t}`)).json.can_manage, true);
    const later = await create({ starts_at: iso(H) });
    assert.match((await s1.post(`/api/tournaments/${later}/play`)).json.error.message, /pas encore commencé/);
    await s1.post(`/api/tournaments/${t}/play`);
    db.run('UPDATE tournaments SET starts_at = ?, ends_at = ? WHERE id = ?', iso(-2 * H), iso(-H), t);
    assert.match((await s1.post(`/api/tournaments/${t}/answer`, { round: 1, index: 1, choice: 0 })).json.error.message, /terminé/);
  });
});

test('notifications : ouverture aux étudiants invités, résultat aux participants, une seule fois', async () => {
  const t = await create({ program_ids: [w.ids.prog, w.ids.prog2] });
  const notes = (kind: string) => db.all<any>('SELECT user_id, title, body FROM notifications WHERE dedupe_key = ? ORDER BY user_id', `tournoi:${kind}:${t}`);
  tickTournaments(iso()); tickTournaments(iso());
  assert.deepEqual(notes('debut').map((n) => n.user_id), [w.ids.stu1, w.ids.stu2, w.ids.stu3]);
  assert.equal(notes('fin').length, 0);
  await playRound(s3, 'stu3', t, 2);
  tickTournaments(iso(25 * H)); tickTournaments(iso(25 * H));
  assert.deepEqual(notes('fin').map((n) => [n.user_id, n.body]), [[w.ids.stu3, 'La filière SIR l’emporte.']]);
});

test('classement des parties en direct par promo et par filière', async () => {
  db.run("INSERT INTO game_scores(user_id, game, score, max_score, multiplayer, rank, players) VALUES (?,'duel',7000,10000,1,1,2), (?,'duel',3000,10000,1,2,2), (?,'duel',4000,10000,1,2,2)", w.ids.stu1, w.ids.stu2, w.ids.stu3);
  const promo = (await s3.get('/api/games/leaderboard?period=all&by=promo')).json;
  assert.deepEqual(promo.map((p: any) => [p.rank, p.code, p.points, p.mine]), [[1, 'L2 GL', 10000, false], [2, 'L3 SIR', 4000, true]]);
  assert.equal((await s3.get('/api/games/leaderboard?period=all&by=program')).json[0].code, 'GL');
  assert.equal((await s3.get('/api/games/leaderboard?by=autre')).status, 422);
});
