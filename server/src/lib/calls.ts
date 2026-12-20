import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { config } from '../config.ts';
import { all, get, run, now } from '../db.ts';
import { pushToUser } from './push.ts';
import { inQuietHours } from './notify.ts';
import { dndState } from './dnd.ts';

/**
 * Appels voix / vidéo 1 à 1 dans la messagerie. Le serveur ne fait QUE la signalisation (qui appelle qui, offre/réponse WebRTC, candidats ICE) :
 * le son et l'image circulent de poste à poste et ne passent jamais par ici. L'état des appels est en mémoire (un redémarrage les coupe).
 * Journal : à la fin, un message « Appel vocal · 3 min 05 s » (ou « manqué ») est ajouté à la conversation.
 */
interface Call {
  id: string; conversationId: number; caller: number; callee: number; video: boolean;
  state: 'ringing' | 'active'; createdAt: number; answeredAt?: number;
  callerName: string; callerSocket: string; calleeSocket?: string; timer?: NodeJS.Timeout;
  pushed?: boolean;   // une notification d'appel a été envoyée aux appareils du destinataire
}
const calls = new Map<string, Call>();
const byUser = new Map<number, string>();
const invites = new Map<number, number[]>();   // limitation : appels lancés par minute et par personne
const MAX_INVITES_PER_MIN = 6;
export const MAX_SIGNAL_BYTES = 16_000;

// Une personne n'est que dans un appel à la fois, à deux ou de groupe : le registre est partagé avec groupCalls.ts
export const isBusy = (userId: number) => byUser.has(userId);
export const setBusy = (userId: number, callId: string) => { byUser.set(userId, callId); };
export const clearBusy = (userId: number, callId: string) => { if (byUser.get(userId) === callId) byUser.delete(userId); };
/** Compte un appel lancé ; faux si la personne en lance trop en une minute. */
export function allowInvite(userId: number) {
  const recent = (invites.get(userId) ?? []).filter((t) => Date.now() - t < 60_000);
  if (recent.length >= MAX_INVITES_PER_MIN) return false;
  invites.set(userId, [...recent, Date.now()]);
  return true;
}

export const activeCallOf = (userId: number) => byUser.get(userId);
export const resetCalls = () => { for (const c of calls.values()) clearTimeout(c.timer); calls.clear(); byUser.clear(); invites.clear(); };

function blocked(a: number, b: number) {
  return !!get('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', a, b, b, a);
}
/** Peut-on faire sonner cette personne par notification ? Il faut un appareil abonné, la catégorie « Messages » autorisée, et être hors des heures de silence. */
export function canRingByPush(userId: number) {
  if (!config.push.enabled || !get('SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1', userId)) return false;
  const pref = get<any>("SELECT in_app, push FROM notification_prefs WHERE user_id = ? AND category = 'message'", userId);
  if (pref && (!pref.in_app || !pref.push)) return false;
  if (dndState(userId).active) return false;   // « ne pas déranger » : ni sonnerie ni notification d'appel
  const q = get<any>('SELECT quiet_from, quiet_to, utc_offset_min FROM notification_settings WHERE user_id = ?', userId);
  return !inQuietHours(q?.quiet_from ?? null, q?.quiet_to ?? null, q?.utc_offset_min ?? 0, Date.now());
}
const fmt = (ms: number) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };

export function registerCallHandlers(io: Server, socket: Socket, isOnline: (id: number) => boolean) {
  const uid: number = socket.data.user.id;
  const room = (id: number) => `user:${id}`;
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
    // remplace la notification « Appel de … » restée à l'écran : on ne laisse pas croire que ça sonne encore
    if (c.pushed && (outcome === 'missed' || outcome === 'cancelled')) void pushToUser(c.callee, { title: `Appel manqué de ${c.callerName}`, link: `/chat/${c.conversationId}`, tag: `call-${c.id}` });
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
    if (!allowInvite(uid)) return reply({ error: 'Trop d’appels en peu de temps. Patientez une minute.' });
    if (byUser.has(uid)) return reply({ error: 'Vous êtes déjà en appel.' });
    const video = p?.video === true;
    const call: Call = { id: crypto.randomBytes(12).toString('base64url'), conversationId: convId, caller: uid, callee, video, state: 'ringing', createdAt: Date.now(), callerName: socket.data.user.name, callerSocket: socket.id };
    const online = isOnline(callee);
    // Hors ligne mais avec les notifications activées : l'appel sonne par notification (jusqu'à la fin du délai) ; sinon « appel manqué » tout de suite
    const reachable = canRingByPush(callee);
    if (!online && !reachable) {
      calls.set(call.id, call); end(call, 'missed');   // laisse une trace « appel manqué » dans la conversation
      return reply({ error: 'Cette personne n’est pas connectée : un message « appel manqué » lui a été laissé.' });
    }
    if (byUser.has(callee)) return reply({ error: 'Cette personne est déjà en appel.' });
    // Elle a choisi de ne pas être dérangée (jamais l'emploi du temps d'autrui n'est révélé) : l'appel ne sonne pas, un « appel manqué » lui est laissé
    if (dndState(callee).active) {
      calls.set(call.id, call); end(call, 'missed');
      return reply({ error: 'Cette personne ne souhaite pas être dérangée pour le moment : un message « appel manqué » lui a été laissé.' });
    }
    calls.set(call.id, call); byUser.set(uid, call.id); byUser.set(callee, call.id);
    call.timer = setTimeout(() => end(call, 'missed'), config.calls.ringSeconds * 1000);
    call.timer.unref?.();
    const me = socket.data.user;
    if (online) io.to(room(callee)).emit('call:incoming', { id: call.id, conversationId: convId, video, from: { id: uid, name: me.name } });
    // Même « en ligne » : un téléphone verrouillé garde parfois sa connexion sans pouvoir sonner. La notification expire avec la sonnerie.
    if (reachable) {
      call.pushed = true;
      void pushToUser(callee, { title: `Appel ${video ? 'vidéo' : 'vocal'} de ${me.name}`, body: 'Touchez pour répondre', link: `/chat/${convId}`, tag: `call-${call.id}`, urgent: true, ttl: config.calls.ringSeconds });
    }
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
    if (c && (c.callerSocket === socket.id || c.calleeSocket === socket.id || (c.state === 'ringing' && c.callee === uid && !c.pushed && !isOnlineAfter(uid)))) end(c, c.state === 'active' ? 'dropped' : c.caller === uid ? 'cancelled' : 'missed');
  });
  // Une personne appelée par notification ouvre l'application : une fois prête, la page demande si un appel l'attend, et il sonne
  socket.on('call:pending', () => {
    const id = byUser.get(uid);
    const c = id ? calls.get(id) : undefined;
    if (!c || c.state !== 'ringing' || c.callee !== uid) return;
    socket.emit('call:incoming', { id: c.id, conversationId: c.conversationId, video: c.video, from: { id: c.caller, name: c.callerName } });
  });
  const isOnlineAfter = (id: number) => (io.sockets.adapter.rooms.get(room(id))?.size ?? 0) > 0;
}
