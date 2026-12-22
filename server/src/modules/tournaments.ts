// Tournois de jeux entre filières. Chacun joue ses manches quand il veut entre le début et la fin ; ses points vont à sa filière et à sa promo.
// Comme pour les parties en direct, le serveur est seul juge : il garde les bonnes réponses, mesure le temps et calcule les scores.
import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now, tx } from '../db.ts';
import { requirePerm, can, type AuthUser } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, conflict, text, id, isoDate } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { notify } from '../lib/notify.ts';
import { drawItems, ensureStarterContent, shuffleQcm } from '../lib/gameItems.ts';
import { rankTeams, teamKey, withRank, type TeamScore } from '../lib/teams.ts';

export const router = Router();
router.use(requirePerm('games.play'));
router.use(async (_req, _res, next) => { try { await ensureStarterContent(); next(); } catch (e) { next(e); } });

const GRACE_MS = 1000;   // temps de trajet toléré sur une connexion lente
const MAX_DAYS = 60;

interface Tournament {
  id: number; title: string; subject: string | null; questions: number; seconds: number; rounds: number; counted: number;
  starts_at: string; ends_at: string; created_by: number | null;
}
interface Question { id: number; q: string; choices: string[]; answer: number; explanation: string | null }
interface Run {
  id: number; tournament_id: number; user_id: number; round: number; questions: string; idx: number;
  phase: 'question' | 'reveal' | 'done'; deadline: number; choice: number | null; gained: number; score: number; started_at: string;
}

const statusOf = (t: Tournament, at = now()) => (at < t.starts_at ? 'upcoming' : at < t.ends_at ? 'open' : 'ended');
function load(tournamentId: number): Tournament {
  const t = get<Tournament>('SELECT * FROM tournaments WHERE id = ? AND cancelled_at IS NULL', tournamentId);
  if (!t) throw notFound('Tournoi');
  return t;
}
const programsOf = (t: Tournament) => all<{ id: number; code: string; name: string }>(
  'SELECT p.id, p.code, p.name FROM tournament_programs tp JOIN programs p ON p.id = tp.program_id WHERE tp.tournament_id = ? ORDER BY p.code', t.id);
const canManage = (u: AuthUser, t: Tournament) => t.created_by === u.id || can(u, 'learn.manage') || can(u, 'academic.manage');

/** Total de chaque joueur (une ligne par équipe représentée, si la personne a changé de promo entre deux manches). */
const scoresOf = (t: Tournament) => all<TeamScore & { first_name: string; last_name: string }>(
  `SELECT r.user_id, SUM(r.score) AS points, r.program_id, p.code AS program_code, p.name AS program_name, r.level_id, l.code AS level_code, u.first_name, u.last_name
   FROM tournament_runs r JOIN users u ON u.id = r.user_id JOIN programs p ON p.id = r.program_id JOIN levels l ON l.id = r.level_id
   WHERE r.tournament_id = ? AND u.status = 'active' GROUP BY r.user_id, r.program_id, r.level_id ORDER BY points DESC, r.user_id`, t.id);

/** Raison pour laquelle la personne ne peut pas jouer, ou null. */
function blocked(u: AuthUser, t: Tournament, programs = programsOf(t)): string | null {
  if (!u.program_id || !u.level_id) return 'Seuls les étudiants rattachés à une filière et à un niveau peuvent jouer.';
  if (programs.length && !programs.some((p) => p.id === u.program_id)) return 'Ce tournoi est réservé à d’autres filières.';
  return null;
}

const winners = (teams: { rank: number; points: number; code: string }[]) => teams.filter((p) => p.rank === 1 && p.points > 0).map((p) => p.code);

function summary(t: Tournament, u: AuthUser) {
  const scores = scoresOf(t);
  const mine = get<{ n: number; points: number | null }>('SELECT COUNT(*) AS n, SUM(score) AS points FROM tournament_runs WHERE tournament_id = ? AND user_id = ?', t.id, u.id)!;
  return {
    id: t.id, title: t.title, subject: t.subject, status: statusOf(t), starts_at: t.starts_at, ends_at: t.ends_at,
    questions: t.questions, seconds: t.seconds, rounds: t.rounds, counted: t.counted, programs: programsOf(t),
    players: new Set(scores.map((s) => s.user_id)).size, leaders: winners(rankTeams(scores, 'program', t.counted)),
    mine: { started: mine.n, points: mine.points ?? 0 },
  };
}

router.get('/', (req, res) => {
  const at = now();
  const rows = all<Tournament>(
    `SELECT * FROM tournaments WHERE cancelled_at IS NULL
     ORDER BY CASE WHEN ends_at <= ? THEN 2 WHEN starts_at > ? THEN 1 ELSE 0 END, CASE WHEN ends_at > ? THEN ends_at END, ends_at DESC LIMIT 30`, at, at, at);
  res.json(rows.map((t) => summary(t, req.user!)));
});

const body = z.object({
  title: text(3, 80),
  subject: z.string().trim().max(60).nullable().optional(),
  questions: z.number().int().min(3).max(20).default(10),
  seconds: z.number().int().min(8).max(60).default(20),
  rounds: z.number().int().min(1).max(5).default(3),
  counted: z.number().int().min(1).max(20).default(5),
  starts_at: isoDate, ends_at: isoDate,
  program_ids: z.array(id).max(100).default([]),
});
router.post('/', requirePerm('games.author'), (req, res) => {
  const b = parse(body, req.body);
  const start = Math.max(Date.parse(b.starts_at), Date.now()), end = Date.parse(b.ends_at);   // un début déjà passé signifie « maintenant »
  if (end - start < 10 * 60_000) throw badRequest('Le tournoi doit durer au moins 10 minutes');
  if (end - start > MAX_DAYS * 86_400_000) throw badRequest(`Le tournoi ne peut pas durer plus de ${MAX_DAYS} jours`);
  const programs = [...new Set(b.program_ids)];
  if (programs.length === 1) throw badRequest('Choisissez au moins deux filières, ou aucune pour les inviter toutes');
  if (programs.some((p) => !get('SELECT 1 FROM programs WHERE id = ?', p))) throw badRequest('Filière inconnue');
  const subject = b.subject || null;
  if (drawItems(['qcm', 'vf'], subject, b.questions).length < b.questions) throw badRequest('Pas assez de questions dans cette matière pour une manche');
  const tournamentId = tx(() => {
    const r = run('INSERT INTO tournaments(title, subject, questions, seconds, rounds, counted, starts_at, ends_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
      b.title, subject, b.questions, b.seconds, b.rounds, b.counted, new Date(start).toISOString(), new Date(end).toISOString(), req.user!.id);
    for (const p of programs) run('INSERT INTO tournament_programs(tournament_id, program_id) VALUES (?,?)', r.id, p);
    return r.id;
  });
  audit(req, 'games.tournament.create', 'tournament', tournamentId, { title: b.title });
  res.status(201).json(summary(load(tournamentId), req.user!));
});

/** Filières proposées à la création d'un tournoi. */
router.get('/programs', requirePerm('games.author'), (_req, res) => {
  res.json(all('SELECT id, code, name FROM programs ORDER BY name'));
});

router.get('/:id', (req, res) => {
  const u = req.user!;
  const t = load(parse(id, req.params.id));
  const scores = scoresOf(t);
  const byUser = new Map<number, { user_id: number; name: string; promo: string; points: number }>();
  for (const s of scores) {
    const p = byUser.get(s.user_id);
    if (p) p.points += s.points;
    else byUser.set(s.user_id, { user_id: s.user_id, name: `${s.first_name} ${s.last_name.charAt(0)}.`, promo: `${s.level_code} ${s.program_code}`, points: s.points });
  }
  const players = withRank([...byUser.values()].sort((a, b) => b.points - a.points || a.user_id - b.user_id)).map((p) => ({ ...p, me: p.user_id === u.id }));
  const open = get<{ round: number }>("SELECT round FROM tournament_runs WHERE tournament_id = ? AND user_id = ? AND phase != 'done'", t.id, u.id);
  const mark = (kind: 'program' | 'promo') => rankTeams(scores, kind, t.counted).map((x) => ({ ...x, mine: x.key === teamKey(kind, u) }));
  res.json({
    ...summary(t, u),
    blocked: blocked(u, t), resume: open?.round ?? null, can_manage: canManage(u, t),
    by_program: mark('program'), by_promo: mark('promo'),
    by_player: [...players.slice(0, 20), ...players.slice(20).filter((p) => p.me)],
  });
});

router.delete('/:id', requirePerm('games.author'), (req, res) => {
  const t = load(parse(id, req.params.id));
  if (!canManage(req.user!, t)) throw forbidden('Vous ne pouvez annuler que vos propres tournois');
  run('UPDATE tournaments SET cancelled_at = ? WHERE id = ?', now(), t.id);
  audit(req, 'games.tournament.cancel', 'tournament', t.id, { title: t.title });
  res.json({ ok: true });
});

// ── Jouer une manche ──

/** Ce que l'appareil a le droit de voir : jamais la bonne réponse avant la révélation. */
function view(r: Run, t: Tournament) {
  const questions = JSON.parse(r.questions) as Question[];
  const q = questions[r.idx];
  const base = { round: r.round, rounds: t.rounds, index: r.idx + 1, total: questions.length, seconds: t.seconds, score: r.score, phase: r.phase };
  if (r.phase === 'done') return base;
  return {
    ...base, question: { q: q.q, choices: q.choices },
    ...(r.phase === 'question' ? { remaining_ms: Math.max(0, r.deadline - Date.now()) } : { reveal: { answer: q.answer, choice: r.choice, gained: r.gained, explanation: q.explanation } }),
  };
}

const current = (t: Tournament, userId: number) => get<Run>("SELECT * FROM tournament_runs WHERE tournament_id = ? AND user_id = ? AND phase != 'done'", t.id, userId);

function reveal(r: Run, t: Tournament, choice: number | null, at: number) {
  const questions = JSON.parse(r.questions) as Question[];
  const total = t.seconds * 1000;
  const left = Math.max(0, Math.min(total, r.deadline - at));
  const gained = choice === questions[r.idx].answer ? Math.round(1000 * (0.5 + 0.5 * (left / total))) : 0;   // même barème que le duel et le salon
  run("UPDATE tournament_runs SET phase = 'reveal', choice = ?, gained = ?, score = score + ? WHERE id = ?", choice, gained, gained, r.id);
  if (r.idx === questions.length - 1) {   // dernière réponse : la manche entre dans la progression personnelle, pas dans le classement des parties en direct
    run('INSERT INTO game_scores(user_id, game, subject, score, max_score, duration_ms) VALUES (?,?,?,?,?,?)', r.user_id, 'tournoi', t.subject, r.score + gained, questions.length * 1000, at - Date.parse(r.started_at));
  }
}

/** Une question dont le temps est écoulé (page fermée, connexion perdue) est comptée sans réponse. */
function settle(r: Run, t: Tournament): Run {
  if (r.phase !== 'question' || Date.now() <= r.deadline + GRACE_MS) return r;
  reveal(r, t, null, Date.now());
  return get<Run>('SELECT * FROM tournament_runs WHERE id = ?', r.id)!;
}

function openFor(u: AuthUser, tournamentId: unknown) {
  const t = load(parse(id, tournamentId));
  const s = statusOf(t);
  if (s === 'upcoming') throw conflict('Le tournoi n’a pas encore commencé');
  if (s === 'ended') throw conflict('Le tournoi est terminé');
  const why = blocked(u, t);
  if (why) throw forbidden(why);
  return t;
}

/** Commence la manche suivante, ou reprend celle qui est en cours. */
router.post('/:id/play', (req, res) => {
  const u = req.user!;
  const t = openFor(u, req.params.id);
  const open = current(t, u.id);
  if (open) return void res.json(view(tx(() => settle(open, t)), t));
  const past = all<{ questions: string }>('SELECT questions FROM tournament_runs WHERE tournament_id = ? AND user_id = ?', t.id, u.id);
  if (past.length >= t.rounds) throw conflict('Vous avez joué toutes vos manches');
  // Questions nouvelles d'abord ; celles des manches précédentes ne reviennent que si la banque est trop petite
  const seen = new Set(past.flatMap((p) => (JSON.parse(p.questions) as Question[]).map((q) => q.id)));
  const pool = drawItems(['qcm', 'vf'], t.subject, 1000);
  const items = [...pool.filter((i) => !seen.has(i.id)), ...pool.filter((i) => seen.has(i.id))].slice(0, t.questions);
  if (!items.length) throw conflict('Plus aucune question disponible dans cette matière');
  const questions: Question[] = items.map((it) => (it.kind === 'qcm'
    ? { id: it.id, ...shuffleQcm(it.payload), explanation: it.explanation }
    : { id: it.id, q: it.payload.q, choices: ['Vrai', 'Faux'], answer: it.payload.answer ? 0 : 1, explanation: it.explanation }));
  run('INSERT INTO tournament_runs(tournament_id, user_id, program_id, level_id, round, questions, deadline) VALUES (?,?,?,?,?,?,?)',
    t.id, u.id, u.program_id, u.level_id, past.length + 1, JSON.stringify(questions), Date.now() + t.seconds * 1000);
  res.status(201).json(view(current(t, u.id)!, t));
});

/** Répond à la question en cours. `choice: null` : temps écoulé sur l'appareil. */
router.post('/:id/answer', (req, res) => {
  const t = openFor(req.user!, req.params.id);
  const b = parse(z.object({ round: z.number().int(), index: z.number().int(), choice: z.number().int().min(0).nullable() }), req.body);
  const r = current(t, req.user!.id);
  if (!r || r.phase !== 'question' || r.round !== b.round || r.idx + 1 !== b.index) throw conflict('Cette question n’est plus en cours');
  const q = (JSON.parse(r.questions) as Question[])[r.idx];
  if (b.choice !== null && b.choice >= q.choices.length) throw badRequest('Choix invalide');
  const at = Date.now();
  tx(() => reveal(r, t, at > r.deadline + GRACE_MS ? null : b.choice, at));
  res.json(view(current(t, req.user!.id)!, t));
});

/** Passe à la question suivante ; après la dernière, la manche est terminée. Le chronomètre ne démarre qu'ici. */
router.post('/:id/next', (req, res) => {
  const t = openFor(req.user!, req.params.id);
  const b = parse(z.object({ round: z.number().int(), index: z.number().int() }), req.body);
  const r = current(t, req.user!.id);
  if (!r || r.phase !== 'reveal' || r.round !== b.round || r.idx + 1 !== b.index) throw conflict('Répondez d’abord à la question en cours');
  const last = r.idx + 1 >= (JSON.parse(r.questions) as Question[]).length;
  if (last) run("UPDATE tournament_runs SET phase = 'done' WHERE id = ?", r.id);
  else run("UPDATE tournament_runs SET phase = 'question', idx = idx + 1, choice = NULL, gained = 0, deadline = ? WHERE id = ?", Date.now() + t.seconds * 1000, r.id);
  res.json(view(get<Run>('SELECT * FROM tournament_runs WHERE id = ?', r.id)!, t));
});

/** Appelé chaque minute : annonce l'ouverture aux étudiants invités, puis le résultat aux participants (une seule fois chacun). */
export function tickTournaments(at: string) {
  for (const t of all<Tournament>('SELECT * FROM tournaments WHERE cancelled_at IS NULL AND start_notified_at IS NULL AND starts_at <= ? AND ends_at > ?', at, at)) {
    run('UPDATE tournaments SET start_notified_at = ? WHERE id = ?', at, t.id);
    const students = all<{ id: number }>(
      `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE r.code = 'student' AND u.status = 'active' AND u.program_id IS NOT NULL AND u.level_id IS NOT NULL
         AND (NOT EXISTS (SELECT 1 FROM tournament_programs WHERE tournament_id = ?) OR u.program_id IN (SELECT program_id FROM tournament_programs WHERE tournament_id = ?))`, t.id, t.id);
    notify(students.map((s) => s.id), { category: 'event', title: `Tournoi ouvert : ${t.title}`, body: 'Jouez vos manches et marquez des points pour votre filière.', link: `/jeux/tournois/${t.id}`, dedupeKey: `tournoi:debut:${t.id}` });
  }
  for (const t of all<Tournament>('SELECT * FROM tournaments WHERE cancelled_at IS NULL AND end_notified_at IS NULL AND ends_at <= ?', at)) {
    run('UPDATE tournaments SET end_notified_at = ? WHERE id = ?', at, t.id);
    const scores = scoresOf(t);
    const won = winners(rankTeams(scores, 'program', t.counted));
    notify(scores.map((s) => s.user_id), {
      category: 'event', title: `Tournoi terminé : ${t.title}`,
      body: won.length > 1 ? `Filières ex æquo : ${won.join(', ')}.` : won.length ? `La filière ${won[0]} l’emporte.` : 'Le classement final est disponible.',
      link: `/jeux/tournois/${t.id}`, dedupeKey: `tournoi:fin:${t.id}`,
    });
  }
}
