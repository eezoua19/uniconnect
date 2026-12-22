// Jeux éducatifs : contenus (questions, termes, énigmes), cartes mémoire espacées, scores personnels, classement des parties à plusieurs.
// Les parties à plusieurs se jouent en temps réel (lib/gameRooms.ts) : le serveur garde les bonnes réponses et calcule les scores.
import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, text, id, HttpError } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { rankTeams, teamKey, type TeamScore } from '../lib/teams.ts';
import { KINDS, type Kind, drawItems, ensureStarterContent, parseRow, shuffleQcm, subjectsFor, validatePayload } from '../lib/gameItems.ts';

export const router = Router();
router.use(requirePerm('games.play'));
router.use(async (_req, _res, next) => { try { await ensureStarterContent(); next(); } catch (e) { next(e); } });

export const GAMES = ['quiz', 'cartes', 'vf', 'pendu', 'ordre', 'mots-meles', 'mots-croises', 'code', 'escape', 'duel', 'salon'] as const;
const kindList = z.preprocess((v) => (typeof v === 'string' ? v.split(',') : v), z.array(z.enum(KINDS)).min(1).max(5));

/** Contenu prêt à jouer : pour une question à choix multiples, l'ordre des choix est mélangé et la bonne réponse suit. */
const playable = (r: ReturnType<typeof parseRow>) => ({
  id: r.id, kind: r.kind, subject: r.subject, level: r.level, explanation: r.explanation,
  payload: r.kind === 'qcm' ? shuffleQcm(r.payload) : r.payload,
});

router.get('/subjects', (req, res) => {
  const kinds = parse(kindList, req.query.kinds ?? KINDS.join(',')) as Kind[];
  res.json(subjectsFor(kinds));
});

router.get('/items', (req, res) => {
  const q = parse(z.object({ kinds: kindList, subject: z.string().trim().max(60).optional(), limit: z.coerce.number().int().min(1).max(60).default(10) }), req.query);
  res.json(drawItems(q.kinds as Kind[], q.subject || null, q.limit).map(playable));
});

// ── Cartes mémoire (boîtes de Leitner) ──
const BOX_DELAY_H = [0, 0.15, 24, 72, 168, 336];   // boîte 1 : on la revoit presque aussitôt ; boîte 5 : dans 2 semaines
router.get('/cards', (req, res) => {
  const q = parse(z.object({ subject: z.string().trim().max(60).optional(), limit: z.coerce.number().int().min(1).max(40).default(12) }), req.query);
  const rows = all<any>(
    `SELECT i.*, COALESCE(s.box, 0) AS box FROM game_items i LEFT JOIN game_card_state s ON s.item_id = i.id AND s.user_id = ?
     WHERE i.kind = 'term' AND i.archived_at IS NULL ${q.subject ? 'AND i.subject = ? COLLATE NOCASE' : ''} AND (s.item_id IS NULL OR s.due_at <= ?)
     ORDER BY (s.item_id IS NULL), COALESCE(s.box, 0), RANDOM() LIMIT ?`,
    req.user!.id, ...(q.subject ? [q.subject] : []), now(), q.limit,
  );
  const total = get<any>(`SELECT COUNT(*) AS n FROM game_items WHERE kind = 'term' AND archived_at IS NULL ${q.subject ? 'AND subject = ? COLLATE NOCASE' : ''}`, ...(q.subject ? [q.subject] : [])).n;
  res.json({ cards: rows.map((r) => ({ ...playable(parseRow(r)), box: r.box })), total });
});

router.post('/cards/:id', (req, res) => {
  const itemId = parse(id, req.params.id);
  const { known } = parse(z.object({ known: z.boolean() }), req.body);
  if (!get('SELECT 1 FROM game_items WHERE id = ? AND kind = ? AND archived_at IS NULL', itemId, 'term')) throw notFound('Carte');
  const cur = get<any>('SELECT box FROM game_card_state WHERE user_id = ? AND item_id = ?', req.user!.id, itemId);
  const box = known ? Math.min(5, (cur?.box ?? 0) + 1) : 1;
  const due = new Date(Date.now() + BOX_DELAY_H[box] * 3_600_000).toISOString();
  run(`INSERT INTO game_card_state(user_id, item_id, box, due_at, seen) VALUES (?,?,?,?,1)
       ON CONFLICT(user_id, item_id) DO UPDATE SET box = excluded.box, due_at = excluded.due_at, seen = seen + 1`, req.user!.id, itemId, box, due);
  res.json({ box, due_at: due });
});

// ── Scores personnels (solo) ──
// Un score solo est déclaré par l'appareil : il sert à la progression de la personne et n'entre jamais dans un classement.
router.post('/scores', (req, res) => {
  const b = parse(z.object({
    game: z.enum(GAMES.filter((g) => g !== 'duel' && g !== 'salon') as [string, ...string[]]),
    subject: z.string().trim().max(60).nullable().optional(),
    score: z.number().int().min(0).max(2000), max_score: z.number().int().min(1).max(2000), duration_ms: z.number().int().min(0).max(3 * 3_600_000).optional(),
  }).refine((s) => s.score <= s.max_score, { message: 'Score supérieur au maximum', path: ['score'] }), req.body);
  run('INSERT INTO game_scores(user_id, game, subject, score, max_score, duration_ms) VALUES (?,?,?,?,?,?)', req.user!.id, b.game, b.subject ?? null, b.score, b.max_score, b.duration_ms ?? null);
  res.status(201).json(stats(req.user!.id));
});

/** Jours consécutifs (jusqu'à aujourd'hui ou hier) où la personne a joué au moins une partie. */
export function playStreak(days: string[], today = new Date().toISOString().slice(0, 10)): number {
  const set = new Set(days);
  const d = new Date(today + 'T00:00:00Z');
  if (!set.has(today)) d.setUTCDate(d.getUTCDate() - 1);   // pas encore joué aujourd'hui : la série tient jusqu'à ce soir
  let n = 0;
  while (set.has(d.toISOString().slice(0, 10))) { n++; d.setUTCDate(d.getUTCDate() - 1); }
  return n;
}

export const BADGES = [
  { code: 'first', label: 'Première partie', hint: 'Jouer une partie' },
  { code: 'regular', label: 'Régulier', hint: 'Jouer 3 jours de suite' },
  { code: 'steady', label: 'Assidu', hint: 'Jouer 7 jours de suite' },
  { code: 'curious', label: 'Curieux', hint: 'Essayer 5 jeux différents' },
  { code: 'champion', label: 'Champion', hint: 'Gagner une partie à plusieurs' },
  { code: 'centurion', label: 'Centurion', hint: 'Cumuler 1 000 points' },
] as const;

export function stats(userId: number) {
  const tot = get<any>('SELECT COUNT(*) AS games, COALESCE(SUM(score),0) AS xp, COUNT(DISTINCT game) AS kinds FROM game_scores WHERE user_id = ?', userId);
  const days = all<{ d: string }>('SELECT DISTINCT substr(played_at,1,10) AS d FROM game_scores WHERE user_id = ?', userId).map((r) => r.d);
  const streak = playStreak(days);
  const wins = get<any>('SELECT COUNT(*) AS n FROM game_scores WHERE user_id = ? AND multiplayer = 1 AND rank = 1 AND players >= 2', userId).n;
  const best = all<any>('SELECT game, MAX(score) AS best, max_score FROM game_scores WHERE user_id = ? GROUP BY game', userId);
  const earned = new Set<string>();
  if (tot.games >= 1) earned.add('first');
  if (streak >= 3) earned.add('regular');
  if (streak >= 7) earned.add('steady');
  if (tot.kinds >= 5) earned.add('curious');
  if (wins >= 1) earned.add('champion');
  if (tot.xp >= 1000) earned.add('centurion');
  return {
    games: tot.games, xp: tot.xp, streak, wins, best,
    badges: BADGES.map((b) => ({ ...b, earned: earned.has(b.code) })),
    recent: all<any>('SELECT game, subject, score, max_score, multiplayer, rank, players, played_at FROM game_scores WHERE user_id = ? ORDER BY id DESC LIMIT 8', userId),
  };
}
router.get('/me', (req, res) => res.json(stats(req.user!.id)));

// ── Classement : parties à plusieurs seulement (scores calculés par le serveur) ──
const TEAM_COUNTED = 5;   // classement par promo ou filière : les cinq meilleurs totaux de l'équipe s'additionnent
router.get('/leaderboard', (req, res) => {
  const { period, by } = parse(z.object({ period: z.enum(['week', 'all']).default('week'), by: z.enum(['player', 'promo', 'program']).default('player') }), req.query);
  const since = period === 'week' ? new Date(Date.now() - 7 * 86_400_000).toISOString() : '0';
  if (by !== 'player') {
    const scores = all<TeamScore>(
      `SELECT u.id AS user_id, SUM(g.score) AS points, u.program_id, p.code AS program_code, p.name AS program_name, u.level_id, l.code AS level_code
       FROM game_scores g JOIN users u ON u.id = g.user_id JOIN programs p ON p.id = u.program_id JOIN levels l ON l.id = u.level_id
       WHERE g.multiplayer = 1 AND g.played_at >= ? AND u.status = 'active' GROUP BY u.id`, since);
    return void res.json(rankTeams(scores, by, TEAM_COUNTED).slice(0, 20).map((t) => ({ ...t, mine: t.key === teamKey(by, req.user!) })));
  }
  const rows = all<any>(
    `SELECT u.id, u.first_name, u.last_name, SUM(g.score) AS points, COUNT(*) AS games, SUM(CASE WHEN g.rank = 1 AND g.players >= 2 THEN 1 ELSE 0 END) AS wins
     FROM game_scores g JOIN users u ON u.id = g.user_id WHERE g.multiplayer = 1 AND g.played_at >= ? AND u.status = 'active'
     GROUP BY u.id ORDER BY points DESC, wins DESC, u.id LIMIT 20`, since,
  );
  res.json(rows.map((r, i) => ({ rank: i + 1, id: r.id, name: `${r.first_name} ${String(r.last_name).charAt(0)}.`, points: r.points, games: r.games, wins: r.wins, me: r.id === req.user!.id })));
});

// ── Création de contenus (enseignants et administration) ──
const itemBody = z.object({ kind: z.enum(KINDS), subject: text(2, 60), level: z.number().int().min(1).max(3).default(1), payload: z.unknown(), explanation: z.string().trim().max(400).nullable().optional() });
router.post('/items', requirePerm('games.author'), (req, res) => {
  const b = parse(itemBody, req.body);
  let payload: unknown;
  try { payload = validatePayload(b.kind, b.payload); } catch (e: any) {
    const fields: Record<string, string> = {};
    for (const i of e.issues ?? []) fields[`payload.${i.path.join('.')}`] = i.message;
    throw new HttpError(422, 'Contenu invalide', 'validation', fields);
  }
  const r = run('INSERT INTO game_items(kind, subject, level, payload, explanation, author_id) VALUES (?,?,?,?,?,?)', b.kind, b.subject, b.level, JSON.stringify(payload), b.explanation ?? null, req.user!.id);
  audit(req, 'games.item.create', 'game_item', r.id, { kind: b.kind, subject: b.subject });
  res.status(201).json(playable(parseRow(get('SELECT * FROM game_items WHERE id = ?', r.id))));
});

router.get('/mine', requirePerm('games.author'), (req, res) => {
  const rows = all<any>('SELECT * FROM game_items WHERE author_id = ? AND archived_at IS NULL ORDER BY id DESC LIMIT 100', req.user!.id);
  res.json(rows.map(parseRow));
});

router.delete('/items/:id', requirePerm('games.author'), (req, res) => {
  const itemId = parse(id, req.params.id);
  const it = get<any>('SELECT id, author_id, starter FROM game_items WHERE id = ? AND archived_at IS NULL', itemId);
  if (!it) throw notFound('Contenu');
  if (it.author_id !== req.user!.id && !can(req.user, 'learn.manage') && !can(req.user, 'academic.manage')) throw forbidden('Vous ne pouvez retirer que vos propres contenus');
  if (it.starter && !can(req.user, 'learn.manage')) throw badRequest('Les contenus de départ ne peuvent être retirés que par l’administration');
  run('UPDATE game_items SET archived_at = ? WHERE id = ?', now(), itemId);
  audit(req, 'games.item.archive', 'game_item', itemId);
  res.json({ ok: true });
});
