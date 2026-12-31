import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { run } from '../db.ts';
import { drawItems, ensureStarterContent, shuffleQcm } from './gameItems.ts';

/**
 * Parties à plusieurs en temps réel : le duel (2 joueurs) et le salon de quiz (jusqu'à 10, un code à partager).
 * Le serveur est seul juge : il garde les bonnes réponses, mesure le temps et calcule les scores. Les appareils n'envoient qu'un numéro de choix.
 * Une bonne réponse rapporte de 500 à 1000 points selon la vitesse ; une mauvaise ou l'absence de réponse, 0.
 */
export const LIMITS = { duel: 2, salon: 10 };   // salon : 10 par défaut ; l'organisateur peut choisir un autre plafond, ou aucun (illimité)
export const MIN_QUESTIONS = 3;
/** Au-delà, l'état envoyé à chaque joueur est ALLÉGÉ (classement des meilleurs + soi-même) : sinon chaque réponse rediffuserait la liste entière à tous (n²). */
export const BIG_ROOM = 50;
export const TOP_SHOWN = 20;
/** Même « illimité » a un plafond de sécurité par salon : au-delà, la mémoire et la bande passante du serveur ne suivent plus. */
export const HARD_MAX = 5000;
export const TIMINGS = { minSeconds: 8, revealMs: 3500, graceMs: 400, dropMs: 15_000, idleMs: 30 * 60_000, doneKeepMs: 10 * 60_000 };
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sans 0, O, 1, I

type Mode = 'duel' | 'salon';
type Phase = 'lobby' | 'question' | 'reveal' | 'done';
interface Player { id: number; name: string; score: number; choice: number | null; answeredAt: number | null; gained: number; connected: boolean; drop?: NodeJS.Timeout }
interface Q { q: string; choices: string[]; answer: number; explanation: string | null }
interface Room {
  code: string; mode: Mode; max: number; hostId: number; subject: string | null; seconds: number; questions: Q[];
  players: Map<number, Player>; phase: Phase; index: number; deadline: number; timer?: NodeJS.Timeout; startedAt: number; forfeit?: number;
  ranking?: { id: number; name: string; score: number; rank: number }[];
}
const rooms = new Map<string, Room>();
const inRoom = new Map<number, string>();
let server: Server | undefined;

export const resetGameRooms = () => { for (const r of rooms.values()) clearTimeout(r.timer); for (const r of rooms.values()) for (const p of r.players.values()) clearTimeout(p.drop); rooms.clear(); inRoom.clear(); };
const cap = (r: Room) => (r.mode === 'duel' ? LIMITS.duel : Math.min(r.max, HARD_MAX));
const tell = (users: Iterable<number>, event: string, payload: unknown) => { for (const u of users) server?.to(`user:${u}`).emit(event, payload); };
const live = (r: Room) => [...r.players.values()].filter((p) => p.connected);

function view(r: Room, uid?: number) {
  const q = r.questions[r.index - 1];
  const base: any = {
    code: r.code, mode: r.mode, hostId: r.hostId, subject: r.subject, total: r.questions.length, seconds: r.seconds, phase: r.phase, index: r.index, capacity: Number.isFinite(cap(r)) && (r.mode === 'duel' || Number.isFinite(r.max)) ? cap(r) : null, serverNow: Date.now(),
    players: [...r.players.values()].map((p) => ({ id: p.id, name: p.name, score: p.score, answered: p.choice !== null, connected: p.connected })),
  };
  if (r.phase === 'question' && q) { base.question = { q: q.q, choices: q.choices }; base.deadline = r.deadline; }
  if (r.phase === 'reveal' && q) {
    base.question = { q: q.q, choices: q.choices };
    base.reveal = { answer: q.answer, explanation: q.explanation, results: [...r.players.values()].map((p) => ({ id: p.id, choice: p.choice, correct: p.choice === q.answer, gained: p.gained })) };
  }
  if (r.phase === 'done') { base.ranking = r.ranking; base.forfeit = r.forfeit ?? null; }
  if (r.players.size > BIG_ROOM) {
    // Salon très peuplé : meilleurs scores + soi-même + organisateur ; les effectifs complets passent en compteurs.
    const all: any[] = base.players;
    base.playerCount = all.length;
    base.answeredCount = all.filter((p) => p.answered).length;
    const keep = new Set<number>([r.hostId, ...(uid !== undefined ? [uid] : []), ...[...all].sort((a, b) => b.score - a.score).slice(0, TOP_SHOWN).map((p) => p.id)]);
    base.players = all.filter((p) => keep.has(p.id));
    if (base.reveal) base.reveal.results = base.reveal.results.filter((x: any) => x.id === uid);
    if (base.ranking) {
      const top = base.ranking.slice(0, TOP_SHOWN), mine = base.ranking.find((x: any) => x.id === uid);
      base.ranking = mine && !top.includes(mine) ? [...top, mine] : top;
    }
  }
  return base;
}
/**
 * Pousse l'état tout de suite (petit salon) ou au plus une fois par 700 ms (salon très peuplé : un envoi par réponse, par arrivée ou
 * par départ serait ruineux, car chacun est renvoyé à tous les joueurs). Si la phase change entre-temps, ce changement a déjà été poussé.
 */
const pending = new Set<string>();
const pushSoon = (r: Room) => {
  if (r.players.size <= BIG_ROOM) return push(r);
  if (pending.has(r.code)) return;
  pending.add(r.code);
  const phase = r.phase, index = r.index;
  const t = setTimeout(() => { pending.delete(r.code); if (rooms.get(r.code) === r && r.phase === phase && r.index === index) push(r); }, 700);
  t.unref?.();
};
const push = (r: Room) => { for (const id of r.players.keys()) tell([id], 'game:state', view(r, id)); };

function newCode() {
  for (let i = 0; i < 50; i++) {
    const c = Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    if (!rooms.has(c)) return c;
  }
  throw new Error('plus de code libre');
}

function removeRoom(r: Room) {
  clearTimeout(r.timer);
  for (const p of r.players.values()) { clearTimeout(p.drop); if (inRoom.get(p.id) === r.code) inRoom.delete(p.id); }
  rooms.delete(r.code);
}
function armIdle(r: Room, ms: number) { clearTimeout(r.timer); r.timer = setTimeout(() => { tell(r.players.keys(), 'game:closed', { code: r.code, reason: 'Partie expirée' }); removeRoom(r); }, ms); r.timer.unref?.(); }

function nextQuestion(r: Room) {
  r.index++;
  r.phase = 'question';
  for (const p of r.players.values()) { p.choice = null; p.answeredAt = null; p.gained = 0; }
  r.deadline = Date.now() + r.seconds * 1000;
  clearTimeout(r.timer);
  r.timer = setTimeout(() => reveal(r), r.seconds * 1000 + TIMINGS.graceMs);
  r.timer.unref?.();
  push(r);
}

function reveal(r: Room) {
  if (r.phase !== 'question') return;
  const q = r.questions[r.index - 1];
  const total = r.seconds * 1000;
  for (const p of r.players.values()) {
    if (p.choice === q.answer && p.answeredAt !== null) {
      const left = Math.max(0, Math.min(total, r.deadline - p.answeredAt));
      p.gained = Math.round(1000 * (0.5 + 0.5 * (left / total)));
      p.score += p.gained;
    }
  }
  r.phase = 'reveal';
  clearTimeout(r.timer);
  push(r);
  r.timer = setTimeout(() => (r.index >= r.questions.length ? finish(r) : nextQuestion(r)), TIMINGS.revealMs);
  r.timer.unref?.();
}

/** Classement « à la compétition » : deux joueurs à égalité partagent la place, la suivante est sautée. */
export function rank(players: { id: number; name: string; score: number }[]) {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const out: (typeof sorted[number] & { rank: number })[] = [];
  sorted.forEach((p, i) => out.push({ ...p, rank: i > 0 && sorted[i - 1].score === p.score ? out[i - 1].rank : i + 1 }));
  return out;
}

function finish(r: Room, forfeitedBy?: number) {
  if (r.phase === 'done') return;
  clearTimeout(r.timer);
  r.phase = 'done';
  let ranking = rank([...r.players.values()].map((p) => ({ id: p.id, name: p.name, score: p.score })));
  if (forfeitedBy) {   // abandon d'un duel : l'autre l'emporte quel que soit le score
    r.forfeit = forfeitedBy;
    ranking = ranking.map((p) => ({ ...p, rank: p.id === forfeitedBy ? 2 : 1 }));
  }
  r.ranking = ranking;
  const max = r.questions.length * 1000;
  for (const p of ranking) {
    try { run('INSERT INTO game_scores(user_id, game, subject, score, max_score, multiplayer, rank, players, duration_ms) VALUES (?,?,?,?,?,1,?,?,?)', p.id, r.mode, r.subject, p.score, max, p.rank, ranking.length, Date.now() - r.startedAt); }
    catch { /* compte supprimé pendant la partie : rien à enregistrer */ }
  }
  push(r);
  for (const p of r.players.values()) if (inRoom.get(p.id) === r.code) inRoom.delete(p.id);
  armIdle(r, TIMINGS.doneKeepMs);
}

/** Un joueur quitte (ou est déclaré parti). */
function leave(r: Room, userId: number) {
  const p = r.players.get(userId);
  if (!p) return;
  clearTimeout(p.drop);
  if (inRoom.get(userId) === r.code) inRoom.delete(userId);
  if (r.phase === 'done') { r.players.delete(userId); if (!r.players.size) removeRoom(r); return; }
  if (r.phase === 'lobby') {
    r.players.delete(userId);
    if (!r.players.size) return removeRoom(r);
    if (r.hostId === userId) {
      if (r.mode === 'duel') { tell([...r.players.keys()], 'game:closed', { code: r.code, reason: 'L’organisateur a quitté la partie' }); tell([userId], 'game:closed', { code: r.code, reason: '' }); return removeRoom(r); }
      r.hostId = r.players.keys().next().value!;
    }
    tell([userId], 'game:closed', { code: r.code, reason: '' });
    return pushSoon(r);
  }
  // partie en cours
  if (r.mode === 'duel') { p.connected = false; tell([userId], 'game:closed', { code: r.code, reason: '' }); return finish(r, userId); }
  // Salon : celui qui part n'apparaît plus ni au classement ni dans les scores enregistrés
  r.players.delete(userId);
  tell([userId], 'game:closed', { code: r.code, reason: '' });
  if (r.hostId === userId) { const next = live(r)[0]; if (next) r.hostId = next.id; }
  if (live(r).length < 2) {   // le salon n'a plus assez de joueurs : on clôt avec le classement actuel
    for (const q of [...r.players.values()]) if (!q.connected) r.players.delete(q.id);
    return finish(r);
  }
  maybeReveal(r);
  push(r);
}
function maybeReveal(r: Room) { if (r.phase === 'question' && live(r).every((p) => p.choice !== null)) reveal(r); }

const fail = (error: string) => ({ ok: false, error });

export function registerGameHandlers(io: Server, socket: Socket) {
  server = io;
  const me = socket.data.user as { id: number; name: string; canGames: boolean };
  type Ack = (r: any) => void;
  const safe = (fn: (p: any) => any) => (payload: any, ack?: Ack) => {
    const done: Ack = typeof ack === 'function' ? ack : () => {};
    if (!me.canGames) return done(fail('Les jeux ne sont pas activés pour ton compte'));
    Promise.resolve().then(() => fn(payload ?? {})).then(done, () => done(fail('Action impossible')));
  };
  const roomOf = (code: unknown) => { const r = typeof code === 'string' ? rooms.get(code.toUpperCase()) : undefined; return r && r.players.has(me.id) ? r : undefined; };

  socket.on('game:create', safe(async (p) => {
    const mode: Mode = p.mode === 'duel' ? 'duel' : 'salon';
    const subject = typeof p.subject === 'string' && p.subject.trim() ? p.subject.trim().slice(0, 60) : null;
    const count = Math.max(MIN_QUESTIONS, Math.min(20, Math.floor(Number(p.count)) || 10));
    // Plafond du salon : un nombre (2 au moins), ou "illimite" / null pour ne pas en mettre
    let max = LIMITS.salon;
    if (mode === 'salon' && (p.max === 'illimite' || p.max === null)) max = Infinity;
    else if (mode === 'salon' && p.max !== undefined) { max = Math.floor(Number(p.max)); if (!Number.isFinite(max) || max < 2 || max > 100_000) return fail('Nombre de joueurs invalide'); }
    const seconds = Math.max(TIMINGS.minSeconds, Math.min(60, Math.floor(Number(p.seconds)) || 20));
    const existing = inRoom.get(me.id) && rooms.get(inRoom.get(me.id)!);
    if (existing) { if (existing.phase === 'lobby' || existing.phase === 'done') leave(existing, me.id); else return fail('Tu es déjà dans une partie en cours'); }
    if (rooms.size >= 500) return fail('Trop de parties en cours, réessaie dans un instant');
    await ensureStarterContent();
    const items = drawItems(['qcm', 'vf'], subject, count);
    if (items.length < MIN_QUESTIONS) return fail(`Pas assez de questions pour cette matière (${MIN_QUESTIONS} au minimum)`);
    const questions: Q[] = items.map((it) => it.kind === 'qcm'
      ? { ...shuffleQcm(it.payload), explanation: it.explanation }
      : { q: it.payload.q, choices: ['Vrai', 'Faux'], answer: it.payload.answer ? 0 : 1, explanation: it.explanation });
    const r: Room = { code: newCode(), mode, max, hostId: me.id, subject, seconds, questions, players: new Map(), phase: 'lobby', index: 0, deadline: 0, startedAt: 0 };
    r.players.set(me.id, { id: me.id, name: me.name, score: 0, choice: null, answeredAt: null, gained: 0, connected: true });
    rooms.set(r.code, r); inRoom.set(me.id, r.code); armIdle(r, TIMINGS.idleMs);
    return { ok: true, state: view(r, me.id) };
  }));

  socket.on('game:join', safe((p) => {
    const r = typeof p.code === 'string' ? rooms.get(p.code.trim().toUpperCase()) : undefined;
    if (!r) return fail('Code inconnu ou partie terminée');
    const known = r.players.get(me.id);
    if (known) {   // retour après une coupure
      clearTimeout(known.drop); known.connected = true; inRoom.set(me.id, r.code); pushSoon(r);
      return { ok: true, state: view(r, me.id) };
    }
    if (r.phase !== 'lobby') return fail('La partie a déjà commencé');
    if (r.players.size >= cap(r)) return fail(r.mode === 'duel' ? 'Ce duel est déjà complet' : 'Ce salon est complet');
    const other = inRoom.get(me.id) && rooms.get(inRoom.get(me.id)!);
    if (other) { if (other.phase === 'lobby' || other.phase === 'done') leave(other, me.id); else return fail('Tu es déjà dans une partie en cours'); }
    r.players.set(me.id, { id: me.id, name: me.name, score: 0, choice: null, answeredAt: null, gained: 0, connected: true });
    inRoom.set(me.id, r.code); pushSoon(r);
    return { ok: true, state: view(r, me.id) };
  }));

  socket.on('game:start', safe((p) => {
    const r = roomOf(p.code);
    if (!r) return fail('Partie introuvable');
    if (r.hostId !== me.id) return fail('Seul l’organisateur peut lancer la partie');
    if (r.phase !== 'lobby') return fail('La partie a déjà commencé');
    if (r.players.size < 2) return fail('Il faut au moins deux joueurs');
    r.startedAt = Date.now();
    nextQuestion(r);
    return { ok: true };
  }));

  socket.on('game:answer', safe((p) => {
    const r = roomOf(p.code);
    if (!r || r.phase !== 'question') return fail('Pas de question en cours');
    const pl = r.players.get(me.id)!;
    const q = r.questions[r.index - 1];
    const choice = Number(p.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= q.choices.length) return fail('Choix invalide');
    if (pl.choice !== null) return fail('Réponse déjà donnée');
    const t = Date.now();
    if (t > r.deadline + TIMINGS.graceMs) return fail('Temps écoulé');
    pl.choice = choice; pl.answeredAt = Math.min(t, r.deadline);
    maybeReveal(r);
    if (r.phase === 'question') pushSoon(r);
    return { ok: true };
  }));

  socket.on('game:state', safe((p) => { const r = roomOf(p.code); return r ? { ok: true, state: view(r, me.id) } : fail('Partie introuvable'); }));
  socket.on('game:leave', safe((p) => { const r = roomOf(p.code); if (r) leave(r, me.id); return { ok: true }; }));

  socket.on('disconnect', () => {
    const code = inRoom.get(me.id);
    const r = code ? rooms.get(code) : undefined;
    const pl = r?.players.get(me.id);
    if (!r || !pl || pl.connected === false) return;
    // Plusieurs onglets : on ne retire le joueur que si plus aucune de ses connexions n'est ouverte
    if ((server?.sockets.adapter.rooms.get(`user:${me.id}`)?.size ?? 0) > 0) return;
    if (r.phase === 'lobby' || r.phase === 'done') return leave(r, me.id);
    pl.connected = false; pl.choice = pl.choice ?? -1;
    clearTimeout(pl.drop);
    pl.drop = setTimeout(() => { if (!pl.connected) leave(r, me.id); }, TIMINGS.dropMs);
    pl.drop.unref?.();
    maybeReveal(r);
    pushSoon(r);
  });
}
