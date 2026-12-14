import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { config } from '../config.ts';
import { all, get, run, now } from '../db.ts';

/**
 * Appels voix / vidéo 1 à 1 dans la messagerie. Le serveur ne fait QUE la signalisation (qui appelle qui, offre/réponse WebRTC, candidats ICE) :
 * le son et l'image circulent de poste à poste et ne passent jamais par ici. L'état des appels est en mémoire (un redémarrage les coupe).
 * Journal : à la fin, un message « Appel vocal · 3 min 05 s » (ou « manqué ») est ajouté à la conversation.
 */
interface Call {
  id: string; conversationId: number; caller: number; callee: number; video: boolean;
  state: 'ringing' | 'active'; createdAt: number; answeredAt?: number;
  callerSocket: string; calleeSocket?: string; timer?: NodeJS.Timeout;
}
const calls = new Map<string, Call>();
const byUser = new Map<number, string>();
const invites = new Map<number, number[]>();   // limitation : appels lancés par minute et par personne
const MAX_INVITES_PER_MIN = 6;
const MAX_SIGNAL_BYTES = 16_000;

export const activeCallOf = (userId: number) => byUser.get(userId);
export const resetCalls = () => { for (const c of calls.values()) clearTimeout(c.timer); calls.clear(); byUser.clear(); invites.clear(); };

function blocked(a: number, b: number) {
  return !!get('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', a, b, b, a);
}
const fmt = (ms: number) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };

export function registerCallHandlers(io: Server, socket: Socket, isOnline: (id: number) => boolean) {
  const uid: number = socket.data.user.id;
  const room = (id: number) => `user:${id}`;
  const other = (c: Call) => (c.caller === uid ? c.callee : c.caller);
  const find = (id: unknown) => { const c = typeof id === 'string' ? calls.get(id) : undefined; return c && (c.caller === uid || c.callee === uid) ? c : undefined; };

  function logMessage(c: Call, outcome: 'ended' | 'missed' | 'declined' | 'cancelled' | 'dropped') {
    const kind = c.video ? 'vidéo' : 'vocal';
    const body = outcome === 'ended' || (outcome === 'dropped' && c.answeredAt)
      ? `Appel ${kind} · ${fmt(Date.now() - (c.answeredAt ?? Date.now()))}`
      : outcome === 'declined' ? `Appel ${kind} refusé` : outcome === 'cancelled' ? `Appel ${kind} annulé` : `Appel ${kind} manqué`;
    const r = run('INSERT INTO messages(conversation_id, sender_id, body, client_id) VALUES (?,?,?,?)', c.conversationId, c.caller, body, `call-${c.id}`);
    run('UPDATE conversations SET last_message_at = ? WHERE id = ?', now(), c.conversationId);
    run('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND user_id = ?', r.id, c.conversationId, c.caller);
    const msg = get<any>('SELECT m.id, m.conversation_id, m.sender_id, m.body, m.client_id, m.created_at, NULL AS file_id, NULL AS file_name, NULL AS file_mime, NULL AS file_size FROM messages m WHERE m.id = ?', r.id);
    for (const u of [c.caller, c.callee]) io.to(room(u)).emit('message', msg);
  }

  function end(c: Call, outcome: 'ended' | 'missed' | 'declined' | 'cancelled' | 'dropped') {
    if (!calls.delete(c.id)) return;
    clearTimeout(c.timer);
    if (byUser.get(c.caller) === c.id) byUser.delete(c.caller);
    if (byUser.get(c.callee) === c.id) byUser.delete(c.callee);
    for (const u of [c.caller, c.callee]) io.to(room(u)).emit('call:ended', { id: c.id, reason: outcome });
    try { logMessage(c, outcome); } catch (e) { console.error('[call] journal', e); }
  }

  socket.on('call:invite', (p: { conversationId?: number; video?: boolean }, ack?: (r: any) => void) => {
    const reply = (r: any) => { if (typeof ack === 'function') ack(r); };
    if (!config.calls.enabled) return reply({ error: 'Les appels sont désactivés sur ce site.' });
    if (!socket.data.user.canChat) return reply({ error: 'Action non autorisée.' });
    const convId = Number(p?.conversationId);
    const conv = get<any>('SELECT kind FROM conversations WHERE id = ?', convId);
    const mem = all<{ user_id: number }>('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId).map((m) => m.user_id);
    if (!conv || !mem.includes(uid)) return reply({ error: 'Conversation introuvable.' });
    if (conv.kind !== 'direct' || mem.length !== 2) return reply({ error: 'Les appels sont possibles dans une conversation privée.' });
    const callee = mem.find((m) => m !== uid)!;
    if (blocked(uid, callee)) return reply({ error: 'Vous ne pouvez plus appeler cette personne.' });
    const recent = (invites.get(uid) ?? []).filter((t) => Date.now() - t < 60_000);
    if (recent.length >= MAX_INVITES_PER_MIN) return reply({ error: 'Trop d’appels en peu de temps. Patientez une minute.' });
    invites.set(uid, [...recent, Date.now()]);
    if (byUser.has(uid)) return reply({ error: 'Vous êtes déjà en appel.' });
    const video = p?.video === true;
    const call: Call = { id: crypto.randomBytes(12).toString('base64url'), conversationId: convId, caller: uid, callee, video, state: 'ringing', createdAt: Date.now(), callerSocket: socket.id };
    if (!isOnline(callee)) {
      calls.set(call.id, call); end(call, 'missed');   // laisse une trace « appel manqué » dans la conversation
      return reply({ error: 'Cette personne n’est pas connectée : un message « appel manqué » lui a été laissé.' });
    }
    if (byUser.has(callee)) return reply({ error: 'Cette personne est déjà en appel.' });
    calls.set(call.id, call); byUser.set(uid, call.id); byUser.set(callee, call.id);
    call.timer = setTimeout(() => end(call, 'missed'), config.calls.ringSeconds * 1000);
    call.timer.unref?.();
    const me = socket.data.user;
    io.to(room(callee)).emit('call:incoming', { id: call.id, conversationId: convId, video, from: { id: uid, name: me.name } });
    reply({ ok: true, id: call.id });
  });

  socket.on('call:answer', (p: { id?: string; accept?: boolean }) => {
    const c = find(p?.id);
    if (!c || c.callee !== uid || c.state !== 'ringing') return;
    if (p.accept !== true) return end(c, 'declined');
    clearTimeout(c.timer);
    c.state = 'active'; c.answeredAt = Date.now(); c.calleeSocket = socket.id;
    socket.to(room(uid)).emit('call:taken', { id: c.id });   // les autres onglets de la personne arrêtent de sonner
    io.to(c.callerSocket).emit('call:accepted', { id: c.id });
  });

  socket.on('call:signal', (p: { id?: string; data?: unknown }) => {
    const c = find(p?.id);
    if (!c || c.state !== 'active') return;
    if (JSON.stringify(p.data ?? null).length > MAX_SIGNAL_BYTES) return;
    // relayé uniquement à l'autre participant, jamais ailleurs
    const target = c.caller === uid ? c.calleeSocket : c.callerSocket;
    if (target) io.to(target).emit('call:signal', { id: c.id, data: p.data });
  });

  socket.on('call:end', (p: { id?: string }) => {
    const c = find(p?.id);
    if (!c) return;
    end(c, c.state === 'active' ? 'ended' : c.caller === uid ? 'cancelled' : 'declined');
  });

  socket.on('disconnect', () => {
    const id = byUser.get(uid);
    const c = id ? calls.get(id) : undefined;
    // la personne n'a plus aucune connexion (onglet fermé, coupure) : l'appel s'arrête
    if (c && (c.callerSocket === socket.id || c.calleeSocket === socket.id || (c.state === 'ringing' && c.callee === uid && !isOnlineAfter(uid)))) end(c, c.state === 'active' ? 'dropped' : c.caller === uid ? 'cancelled' : 'missed');
  });
  const isOnlineAfter = (id: number) => (io.sockets.adapter.rooms.get(room(id))?.size ?? 0) > 0;
}
