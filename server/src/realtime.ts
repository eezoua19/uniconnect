import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from './config.ts';
import { resolveSession, SESSION_COOKIE, can } from './lib/auth.ts';
import { setRealtimeEmitter } from './lib/notify.ts';
import { all, get } from './db.ts';
import { registerCallHandlers } from './lib/calls.ts';
import { registerGroupCallHandlers } from './lib/groupCalls.ts';
import { registerGameHandlers } from './lib/gameRooms.ts';

const online = new Map<number, number>();
let io: Server | undefined;

export function isOnline(userId: number) {
  return (online.get(userId) ?? 0) > 0;
}

function parseCookie(header = '') {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function contactsOf(userId: number) {
  return all<{ user_id: number }>(
    `SELECT DISTINCT m2.user_id FROM conversation_members m1 JOIN conversation_members m2 ON m2.conversation_id = m1.conversation_id
     WHERE m1.user_id = ? AND m2.user_id != ? AND m1.left_at IS NULL AND m2.left_at IS NULL`,
    userId, userId,
  ).map((r) => r.user_id);
}

/**
 * Origine autorisée pour la connexion temps réel : l'adresse publique de l'application ou le même hôte.
 * Les clients hors navigateur (tests, outils) n'envoient pas d'en-tête Origin et ne sont pas concernés.
 * Complète SameSite=Lax : une page d'un autre site, ou d'un sous-domaine voisin, ne peut pas ouvrir de WebSocket avec la session.
 */
export function socketOriginAllowed(origin: string | undefined, host: string | undefined) {
  if (!origin) return true;
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  try { if (o.origin === new URL(config.publicUrl).origin) return true; } catch { /* PUBLIC_URL invalide : on compare à l'hôte */ }
  return !!host && o.host === host;
}

const TYPING_EVERY_MS = 2_000;   // un relais « en train d'écrire » au plus toutes les 2 s par conversation et par connexion

export function initRealtime(server: HttpServer) {
  io = new Server(server, {
    path: '/socket.io',
    cors: config.isProd ? undefined : { origin: config.publicUrl, credentials: true },
    pingInterval: 20_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 64 * 1024,
    allowRequest: (req, cb) => {
      const host = config.trustProxy > 0 ? String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '') : req.headers.host;
      cb(null, socketOriginAllowed(req.headers.origin, host));
    },
  });

  io.use((socket, next) => {
    const token = parseCookie(socket.handshake.headers.cookie)[SESSION_COOKIE];
    const user = resolveSession(token);
    if (!user || (user.mfaRequired && !user.mfaVerified)) return next(new Error('unauthenticated'));
    socket.data.user = { id: user.id, sessionId: user.sessionId, name: `${user.first_name} ${user.last_name}`.trim(), canChat: can(user, 'chat.use'), canGames: can(user, 'games.play') };
    next();
  });

  io.on('connection', (socket) => {
    const uid: number = socket.data.user.id;
    socket.join(`user:${uid}`);
    const count = (online.get(uid) ?? 0) + 1;
    online.set(uid, count);
    const visible = get<any>('SELECT show_online FROM users WHERE id = ?', uid)?.show_online;
    if (count === 1 && visible) for (const c of contactsOf(uid)) io!.to(`user:${c}`).emit('presence', { userId: uid, online: true });

    // Indicateur de saisie : relayé uniquement aux membres de la conversation, et limité en fréquence (chaque relais coûte une requête)
    const lastTyping = new Map<number, number>();
    socket.on('typing', (payload: { conversationId: number }) => {
      const convId = Number(payload?.conversationId);
      if (!Number.isInteger(convId) || convId <= 0) return;
      const t = Date.now();
      if (t - (lastTyping.get(convId) ?? 0) < TYPING_EVERY_MS) return;
      lastTyping.set(convId, t);
      const members = all<{ user_id: number }>('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId);
      if (!members.some((m) => m.user_id === uid)) return;
      for (const m of members) if (m.user_id !== uid) io!.to(`user:${m.user_id}`).emit('typing', { conversationId: convId, userId: uid });
    });

    registerCallHandlers(io!, socket, isOnline);
    registerGroupCallHandlers(io!, socket);
    registerGameHandlers(io!, socket);

    // Re-vérifie périodiquement que la session n'a pas été révoquée
    const check = setInterval(() => {
      const s = get<any>('SELECT revoked_at, expires_at FROM sessions WHERE id = ?', socket.data.user.sessionId);
      if (!s || s.revoked_at || s.expires_at < new Date().toISOString()) socket.disconnect(true);
    }, 60_000);

    socket.on('disconnect', () => {
      clearInterval(check);
      const left = (online.get(uid) ?? 1) - 1;
      online.set(uid, left);
      if (left === 0 && visible) for (const c of contactsOf(uid)) io!.to(`user:${c}`).emit('presence', { userId: uid, online: false });
    });
  });

  setRealtimeEmitter((userId, event, payload) => io?.to(`user:${userId}`).emit(event, payload));
  return io;
}

export function emitToUsers(userIds: number[], event: string, payload: unknown) {
  if (!io) return;
  for (const id of new Set(userIds)) io.to(`user:${id}`).emit(event, payload);
}

export function closeRealtime() {
  io?.close();
}
