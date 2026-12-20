import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { config } from '../config.ts';
import { all, get, run, now } from '../db.ts';
import { pushToUser } from './push.ts';
import { dndState } from './dnd.ts';
import { MAX_SIGNAL_BYTES, allowInvite, canRingByPush, clearBusy, isBusy, setBusy } from './calls.ts';

/**
 * Appels de groupe. Comme pour les appels à deux, le serveur ne fait que la mise en relation : chaque participant est relié directement
 * à chacun des autres (pas de serveur de mixage). C'est ce qui limite le nombre de participants : au-delà de 6, un téléphone ne suit plus.
 * L'arrivant propose une connexion à chaque personne déjà présente ; il n'y a donc jamais deux propositions croisées.
 */
export const MAX_GROUP_CALL = 6;
interface Member { userId: number; name: string; socketId: string }
interface GroupCall { id: string; conversationId: number; video: boolean; startedBy: number; startedAt: number; most: number; members: Map<number, Member> }
const rooms = new Map<number, GroupCall>();
let server: Server | undefined;

export const resetGroupCalls = () => { for (const r of rooms.values()) for (const u of r.members.keys()) clearBusy(u, r.id); rooms.clear(); };
const membersOf = (convId: number) => all<{ user_id: number }>('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId).map((m) => m.user_id);
const tell = (users: Iterable<number>, event: string, payload: unknown) => { for (const u of users) server?.to(`user:${u}`).emit(event, payload); };
const view = (r: GroupCall) => ({ conversationId: r.conversationId, id: r.id, video: r.video, startedAt: r.startedAt, members: [...r.members.values()].map((m) => ({ id: m.userId, name: m.name })) });
const announce = (r: GroupCall) => tell(membersOf(r.conversationId), 'gcall:state', r.members.size ? view(r) : { conversationId: r.conversationId, id: r.id, members: [] });
const fmt = (ms: number) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };

/** Trace dans la conversation, une fois tout le monde parti. */
function log(r: GroupCall) {
  const kind = r.video ? 'vidéo' : 'vocal';
  const body = r.most > 1 ? `Appel ${kind} de groupe · ${fmt(Date.now() - r.startedAt)} · ${r.most} participants` : `Appel ${kind} de groupe sans réponse`;
  const ins = run('INSERT INTO messages(conversation_id, sender_id, body, client_id) VALUES (?,?,?,?)', r.conversationId, r.startedBy, body, `call-${r.id}`);
  run('UPDATE conversations SET last_message_at = ? WHERE id = ?', now(), r.conversationId);
  const msg = get<any>('SELECT id, conversation_id, sender_id, body, client_id, created_at FROM messages WHERE id = ?', ins.id);
  tell(membersOf(r.conversationId), 'message', msg);
}

function leave(convId: number, userId: number, socketId?: string) {
  const r = rooms.get(convId);
  const m = r?.members.get(userId);
  if (!r || !m || (socketId && m.socketId !== socketId)) return;
  r.members.delete(userId);
  clearBusy(userId, r.id);
  for (const o of r.members.values()) server?.to(o.socketId).emit('gcall:left', { conversationId: convId, userId });
  if (!r.members.size) rooms.delete(convId);
  announce(r);
  if (!r.members.size) { try { log(r); } catch (e) { console.error('[appel de groupe] journal', e); } }
}

/** Personne retirée du groupe (ou partie) : elle quitte aussi l'appel en cours. */
export function removeFromGroupCall(convId: number, userId: number) {
  const m = rooms.get(convId)?.members.get(userId);
  if (!m) return;
  server?.to(m.socketId).emit('gcall:kicked', { conversationId: convId });
  leave(convId, userId);
}

export function registerGroupCallHandlers(io: Server, socket: Socket) {
  server = io;
  const uid: number = socket.data.user.id;

  socket.on('gcall:join', (p: { conversationId?: number; video?: boolean }, ack?: (r: any) => void) => {
    const reply = (r: any) => { if (typeof ack === 'function') ack(r); };
    if (!config.calls.enabled) return reply({ error: 'Les appels sont désactivés sur ce site.' });
    if (!socket.data.user.canChat) return reply({ error: 'Action non autorisée.' });
    const convId = Number(p?.conversationId);
    const conv = get<any>('SELECT kind, title FROM conversations WHERE id = ?', convId);
    const all_ = conv ? membersOf(convId) : [];
    if (!conv || !all_.includes(uid)) return reply({ error: 'Conversation introuvable.' });
    if (conv.kind !== 'group') return reply({ error: 'Cet appel est réservé aux groupes.' });
    let r = rooms.get(convId);
    const before = r?.members.get(uid);
    if (before?.socketId === socket.id) return reply({ error: 'Vous êtes déjà dans cet appel.' });
    if (before) {   // même personne, autre appareil (ou reconnexion) : le plus récent prend la place
      io.to(before.socketId).emit('gcall:kicked', { conversationId: convId, taken: true });
      for (const o of r!.members.values()) if (o.userId !== uid) io.to(o.socketId).emit('gcall:left', { conversationId: convId, userId: uid });
      r!.members.delete(uid); clearBusy(uid, r!.id);
    }
    if (isBusy(uid)) return reply({ error: 'Vous êtes déjà en appel.' });
    if (r && r.members.size >= MAX_GROUP_CALL) return reply({ error: `Cet appel est complet (${MAX_GROUP_CALL} personnes au maximum).` });
    const starting = !r;
    if (!r) {
      if (!allowInvite(uid)) return reply({ error: 'Trop d’appels en peu de temps. Patientez une minute.' });
      r = { id: crypto.randomBytes(12).toString('base64url'), conversationId: convId, video: p?.video === true, startedBy: uid, startedAt: Date.now(), most: 0, members: new Map() };
      rooms.set(convId, r);
    }
    const peers = [...r.members.values()].map((m) => ({ id: m.userId, name: m.name }));
    r.members.set(uid, { userId: uid, name: socket.data.user.name, socketId: socket.id });
    r.most = Math.max(r.most, r.members.size);
    setBusy(uid, r.id);
    reply({ ok: true, ...view(r), peers });
    announce(r);
    if (!starting) return;
    // Fait sonner les autres membres : ceux qui ont l'application ouverte, et par notification ceux qui l'ont autorisée
    const from = socket.data.user.name;
    for (const u of all_) {
      if (u === uid || isBusy(u) || dndState(u).active) continue;   // « ne pas déranger » : elle verra l'appel en cours dans la conversation
      io.to(`user:${u}`).emit('gcall:ring', { ...view(r), title: conv.title, from });
      if (canRingByPush(u)) void pushToUser(u, { title: `Appel ${r.video ? 'vidéo' : 'vocal'} : ${conv.title}`, body: `${from} appelle le groupe. Touchez pour rejoindre`, link: `/chat/${convId}`, tag: `call-${r.id}`, urgent: true, ttl: config.calls.ringSeconds });
    }
  });

  socket.on('gcall:signal', (p: { conversationId?: number; to?: number; data?: unknown }) => {
    const r = rooms.get(Number(p?.conversationId));
    if (!r || r.members.get(uid)?.socketId !== socket.id) return;
    const target = r.members.get(Number(p.to));
    if (!target || target.userId === uid || JSON.stringify(p.data ?? null).length > MAX_SIGNAL_BYTES) return;
    io.to(target.socketId).emit('gcall:signal', { conversationId: r.conversationId, from: uid, name: r.members.get(uid)!.name, data: p.data });
  });

  // Sous-titres : une ligne de texte transcrite par le navigateur de la personne, relayée aux autres participants, jamais enregistrée
  const captionAt: number[] = [];
  socket.on('gcall:caption', (p: { conversationId?: number; text?: unknown; final?: boolean }) => {
    const r = rooms.get(Number(p?.conversationId));
    if (!r || r.members.get(uid)?.socketId !== socket.id || typeof p.text !== 'string') return;
    const text = p.text.replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!text) return;
    const t = Date.now();
    while (captionAt.length && t - captionAt[0] > 1000) captionAt.shift();
    if (captionAt.length >= 6) return;   // au plus 6 lignes par seconde et par personne
    captionAt.push(t);
    for (const m of r.members.values()) if (m.userId !== uid) io.to(m.socketId).emit('gcall:caption', { conversationId: r.conversationId, from: uid, name: r.members.get(uid)!.name, text, final: !!p.final });
  });

  socket.on('gcall:leave', (p: { conversationId?: number }) => leave(Number(p?.conversationId), uid, socket.id));
  socket.on('disconnect', () => { for (const id of [...rooms.keys()]) leave(id, uid, socket.id); });
  // Page ouverte ou reconnectée : appels en cours dans les groupes de la personne
  socket.on('gcall:list', (ack?: (r: any) => void) => {
    if (typeof ack !== 'function') return;
    ack([...rooms.values()].filter((r) => membersOf(r.conversationId).includes(uid)).map(view));
  });
}
