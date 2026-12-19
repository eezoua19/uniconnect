import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, type AuthUser } from '../lib/auth.ts';
import { config } from '../config.ts';
import { parse, notFound, forbidden, badRequest, text, optId, like, HttpError } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';
import { audit } from '../lib/audit.ts';
import { emitToUsers, isOnline } from '../realtime.ts';
import { ensurePreview, firstLink } from '../lib/linkPreview.ts';
import { removeFromGroupCall } from '../lib/groupCalls.ts';

export const router = Router();
const MAX_MEMBERS = 100;

export function isMember(convId: number, userId: number) {
  return !!get('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL', convId, userId);
}
export function members(convId: number) {
  return all<{ user_id: number }>('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId).map((r) => r.user_id);
}
/** Le créateur du groupe et les responsables nommés gèrent les membres, le nom et la photo. */
export function isManager(convId: number, userId: number) {
  return !!get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL AND (role = 'owner' OR is_admin = 1)", convId, userId);
}
/** Un groupe ne reste jamais sans responsable : à défaut, le plus ancien membre le devient. */
export function keepGroupsManaged() {
  run(`UPDATE conversation_members SET is_admin = 1 WHERE rowid IN (
         SELECT (SELECT m.rowid FROM conversation_members m WHERE m.conversation_id = c.id AND m.left_at IS NULL ORDER BY m.joined_at, m.user_id LIMIT 1)
         FROM conversations c WHERE c.kind = 'group' AND NOT EXISTS (
           SELECT 1 FROM conversation_members o WHERE o.conversation_id = c.id AND o.left_at IS NULL AND (o.role = 'owner' OR o.is_admin = 1)))`);
}
export function blockedBetween(a: number, b: number) {
  return !!get('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', a, b, b, a);
}

registerFileScope('chat', (user, convId) => isMember(convId, user.id));

/** Ouvre (ou retrouve) la conversation privée entre deux personnes. Utilisée aussi par UniTrouve. */
export function openDirectConversation(a: number, b: number, context?: { entity: string; id: number }) {
  if (a === b) throw badRequest('Impossible de vous écrire à vous-même');
  const other = get<any>("SELECT id FROM users WHERE id = ? AND status = 'active'", b);
  if (!other) throw notFound('Destinataire');
  if (blockedBetween(a, b)) throw forbidden('La conversation est bloquée entre vous et cette personne');
  const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
  const existing = get<any>('SELECT id FROM conversations WHERE direct_key = ?', key);
  if (existing) {
    run('UPDATE conversation_members SET left_at = NULL WHERE conversation_id = ?', existing.id);
    if (context) run('UPDATE conversations SET context_entity = ?, context_id = ? WHERE id = ?', context.entity, context.id, existing.id);
    return existing.id as number;
  }
  return tx(() => {
    const c = run('INSERT INTO conversations(kind, direct_key, created_by, context_entity, context_id) VALUES (?,?,?,?,?)', 'direct', key, a, context?.entity ?? null, context?.id ?? null);
    run('INSERT INTO conversation_members(conversation_id, user_id, role) VALUES (?,?,?), (?,?,?)', c.id, a, 'owner', c.id, b, 'member');
    return c.id;
  });
}

/** Serveurs STUN/TURN pour les appels (les identifiants TURN ne sont remis qu'aux personnes connectées autorisées à discuter). */
router.get('/call-config', requirePerm('chat.use'), (_req, res) => {
  const c = config.calls;
  const iceServers: any[] = [];
  if (c.stunUrls.length) iceServers.push({ urls: c.stunUrls });
  if (c.turnUrls.length) iceServers.push({ urls: c.turnUrls, username: c.turnUsername, credential: c.turnCredential });
  res.json({ enabled: c.enabled, iceServers, relay: c.turnUrls.length > 0 });
});

router.get('/users', requirePerm('chat.use'), (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.json([]);
  res.json(all(
    `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, p.code AS program_code, l.code AS level_code,
       (SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY r.rank DESC LIMIT 1) AS role_name
     FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     WHERE u.status = 'active' AND u.id != ? AND (u.first_name || ' ' || u.last_name LIKE ? ESCAPE '\\' OR u.last_name || ' ' || u.first_name LIKE ? ESCAPE '\\')
     ORDER BY u.last_name LIMIT 15`,
    req.user!.id, like(q), like(q),
  ));
});

/** Accusé « reçu » : la personne a chargé ses conversations (ou était connectée à l'arrivée du message). */
export function markDelivered(userId: number, convId?: number) {
  const changed = all<{ conversation_id: number; max_id: number }>(
    `SELECT m.conversation_id, (SELECT MAX(x.id) FROM messages x WHERE x.conversation_id = m.conversation_id) AS max_id
     FROM conversation_members m WHERE m.user_id = ? AND m.left_at IS NULL AND (? IS NULL OR m.conversation_id = ?)`,
    userId, convId ?? null, convId ?? null,
  ).filter((r) => r.max_id != null);
  for (const c of changed) {
    const r = run('UPDATE conversation_members SET last_delivered_id = ? WHERE conversation_id = ? AND user_id = ? AND last_delivered_id < ?', c.max_id, c.conversation_id, userId, c.max_id);
    if (r.changes) emitToUsers(members(c.conversation_id).filter((m) => m !== userId), 'delivered', { conversationId: c.conversation_id, userId, lastDeliveredId: c.max_id });
  }
}

router.post('/delivered', requirePerm('chat.use'), (req, res) => {
  const { conversation_id } = parse(z.object({ conversation_id: optId }), req.body ?? {});
  markDelivered(req.user!.id, conversation_id ?? undefined);
  res.json({ ok: true });
});

router.get('/conversations', requirePerm('chat.use'), (req, res) => {
  const uid = req.user!.id;
  markDelivered(uid);
  const rows = all<any>(
    `SELECT c.id, c.kind, c.title, c.avatar_file_id, c.context_entity, c.context_id, c.last_message_at, c.created_at, m.last_read_id,
       (SELECT COUNT(*) FROM messages x WHERE x.conversation_id = c.id AND x.id > m.last_read_id AND x.sender_id != ? AND x.deleted_at IS NULL) AS unread,
       (SELECT json_object('id', x.id, 'body', x.body, 'sender_id', x.sender_id, 'created_at', x.created_at, 'has_file', x.file_id IS NOT NULL,
               'poll', EXISTS (SELECT 1 FROM polls p WHERE p.message_id = x.id),
               'file_mime', (SELECT f.mime FROM files f WHERE f.id = x.file_id))
          FROM messages x WHERE x.conversation_id = c.id AND x.deleted_at IS NULL ORDER BY x.id DESC LIMIT 1) AS last_message,
       (SELECT MIN(o.last_read_id) FROM conversation_members o WHERE o.conversation_id = c.id AND o.user_id != ? AND o.left_at IS NULL) AS others_read_id,
       (SELECT MIN(o.last_delivered_id) FROM conversation_members o WHERE o.conversation_id = c.id AND o.user_id != ? AND o.left_at IS NULL) AS others_delivered_id
     FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = ? AND m.left_at IS NULL
     ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 100`,
    uid, uid, uid, uid,
  );
  const out = rows.map((c) => {
    const people = all<any>(
      `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, u.show_online, CASE WHEN m.role = 'owner' THEN 'owner' WHEN m.is_admin = 1 THEN 'admin' ELSE 'member' END AS role FROM conversation_members m JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = ? AND m.left_at IS NULL`, c.id,
    ).map((p) => ({ id: p.id, first_name: p.first_name, last_name: p.last_name, avatar_file_id: p.avatar_file_id, online: p.show_online ? isOnline(p.id) : null, role: p.role }));
    const others = people.filter((p) => p.id !== uid);
    return {
      ...c,
      last_message: c.last_message ? JSON.parse(c.last_message) : null,
      members: people,
      display_title: c.kind === 'group' ? c.title : others.map((o) => `${o.first_name} ${o.last_name}`).join(', ') || 'Conversation',
      blocked: c.kind === 'direct' && others[0] ? blockedBetween(uid, others[0].id) : false,
    };
  });
  res.json(out);
});

router.post('/conversations', requirePerm('chat.use'), (req, res) => {
  const b = parse(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('direct'), user_id: z.coerce.number().int().positive() }),
    z.object({ kind: z.literal('group'), title: text(2, 80), member_ids: z.array(z.coerce.number().int().positive()).min(1).max(100) }),
  ]), req.body);
  const uid = req.user!.id;
  if (b.kind === 'direct') return res.json({ id: openDirectConversation(uid, b.user_id) });
  const ids = [...new Set(b.member_ids.filter((i) => i !== uid))];
  const valid = all<{ id: number }>(`SELECT id FROM users WHERE status = 'active' AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)).map((r) => r.id);
  const id = tx(() => {
    const c = run('INSERT INTO conversations(kind, title, created_by) VALUES (?,?,?)', 'group', b.title, uid);
    run('INSERT INTO conversation_members(conversation_id, user_id, role) VALUES (?,?,?)', c.id, uid, 'owner');
    for (const m of valid) run('INSERT INTO conversation_members(conversation_id, user_id) VALUES (?,?)', c.id, m);
    return c.id;
  });
  emitToUsers(valid, 'conversation', { id });
  res.status(201).json({ id });
});

router.get('/conversations/:id/messages', requirePerm('chat.use'), (req, res) => {
  const convId = Number(req.params.id);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  const before = Number(req.query.before) || null;
  const after = Number(req.query.after) || null;
  // `from` : tout, d'un peu avant ce message jusqu'au dernier (aller à un résultat de recherche, un favori ou un épinglé)
  const from = Number(req.query.from) || null;
  const start = from ? get<any>('SELECT MIN(id) AS id FROM (SELECT id FROM messages WHERE conversation_id = ? AND id <= ? ORDER BY id DESC LIMIT 15)', convId, from)?.id ?? null : null;
  const rows = all<any>(
    `SELECT ${MSG_COLS} FROM messages m LEFT JOIN files f ON f.id = m.file_id AND m.deleted_at IS NULL
     WHERE m.conversation_id = ? AND (? IS NULL OR m.id < ?) AND (? IS NULL OR m.id > ?) AND (? IS NULL OR m.id >= ?)
     ORDER BY m.id DESC LIMIT ${from ? 1500 : 60}`,
    convId, before, before, after, after, start, start,
  ).reverse().map((m) => shapeMessage(m, req.user!.id));
  const reads = all('SELECT user_id, last_read_id, last_delivered_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId);
  const first = rows[0]?.id;
  const more = first ? !!get('SELECT 1 FROM messages WHERE conversation_id = ? AND id < ? LIMIT 1', convId, first) : false;
  const starred = all<{ id: number }>('SELECT s.message_id AS id FROM message_stars s JOIN messages m ON m.id = s.message_id WHERE s.user_id = ? AND m.conversation_id = ?', req.user!.id, convId).map((s) => s.id);
  const reminders = all('SELECT r.message_id, r.remind_at FROM message_reminders r JOIN messages m ON m.id = r.message_id WHERE r.user_id = ? AND m.conversation_id = ?', req.user!.id, convId);
  res.json({ messages: rows, reads, more, starred, reminders, pins: loadPins(convId) });
});

/** Colonnes d'un message, avec la citation (réponse), le statut auquel il répond et les réactions. */
const MSG_COLS = `m.edited_at, m.forwarded, m.mentions,
  (SELECT json_object('url', m.link_url, 'title', l.title, 'description', l.description) FROM link_previews l WHERE l.url = m.link_url AND l.title IS NOT NULL) AS preview,
  (SELECT json_object('question', p.question, 'multiple', p.multiple, 'anonymous', p.anonymous, 'closes_at', p.closes_at, 'closed_at', p.closed_at,
          'options', json((SELECT json_group_array(json_object('id', o.id, 'label', o.label, 'voters', json((SELECT json_group_array(v.user_id) FROM poll_votes v WHERE v.option_id = o.id))))
                      FROM (SELECT * FROM poll_options WHERE message_id = p.message_id ORDER BY position) o))) FROM polls p WHERE p.message_id = m.id) AS poll,
  m.id, m.conversation_id, m.sender_id, CASE WHEN m.deleted_at IS NULL THEN m.body ELSE NULL END AS body, m.client_id, m.created_at, m.deleted_at,
  f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size,
  (SELECT json_object('id', r.id, 'sender_id', r.sender_id, 'body', CASE WHEN r.deleted_at IS NULL THEN substr(r.body, 1, 200) END,
          'deleted', CASE WHEN r.deleted_at IS NOT NULL THEN json('true') ELSE json('false') END, 'has_file', CASE WHEN r.file_id IS NOT NULL THEN json('true') ELSE json('false') END,
          'voice', CASE WHEN (SELECT f2.mime FROM files f2 WHERE f2.id = r.file_id) LIKE 'audio/%' THEN json('true') ELSE json('false') END) FROM messages r WHERE r.id = m.reply_to_id) AS reply_to,
  CASE WHEN m.status_preview IS NOT NULL THEN json_object('id', m.status_id, 'preview', m.status_preview, 'expired',
       CASE WHEN m.status_id IS NULL OR (SELECT s.expires_at FROM statuses s WHERE s.id = m.status_id) < strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN json('true') ELSE json('false') END) END AS status_reply,
  (SELECT json_group_array(json_object('user_id', x.user_id, 'emoji', x.emoji)) FROM message_reactions x WHERE x.message_id = m.id) AS reactions`;

/**
 * Sondage tel qu'il est envoyé aux membres. Anonyme : seuls les totaux partent ; les choix de la personne (`mine`) ne figurent
 * que dans une réponse qui lui est destinée, jamais dans ce qui est diffusé au groupe.
 */
function shapePoll(json: string, viewer?: number) {
  const p = JSON.parse(json);
  const people = new Set<number>(p.options.flatMap((o: any) => o.voters)).size;
  const mine = viewer ? { mine: p.options.filter((o: any) => o.voters.includes(viewer)).map((o: any) => o.id) } : {};
  return {
    ...p, ...mine, people, anonymous: !!p.anonymous, closed_at: p.closed_at ?? (p.closes_at && p.closes_at <= now() ? p.closes_at : null),
    options: p.options.map((o: any) => ({ id: o.id, label: o.label, count: o.voters.length, voters: p.anonymous ? [] : o.voters })),
  };
}

function shapeMessage(m: any, viewer?: number) {
  return {
    ...m,
    reply_to: m.reply_to ? JSON.parse(m.reply_to) : null,
    status_reply: m.status_reply ? JSON.parse(m.status_reply) : null,
    reactions: m.deleted_at ? [] : JSON.parse(m.reactions ?? '[]'),
    forwarded: !!m.forwarded,
    mentions: m.deleted_at ? [] : JSON.parse(m.mentions ?? '[]'),
    preview: m.preview && !m.deleted_at ? JSON.parse(m.preview) : null,
    poll: m.poll && !m.deleted_at ? shapePoll(m.poll, viewer) : null,
  };
}

/** Messages épinglés d'une conversation, le plus récent en premier. */
export function loadPins(convId: number) {
  return all<any>(`SELECT m.id, m.sender_id, substr(m.body, 1, 200) AS body, f.mime AS file_mime, p.pinned_by FROM message_pins p JOIN messages m ON m.id = p.message_id LEFT JOIN files f ON f.id = m.file_id
    WHERE p.conversation_id = ? AND m.deleted_at IS NULL ORDER BY p.created_at DESC, m.id DESC`, convId);
}

/** Membres d'un groupe cités dans le texte (« @Prénom Nom », ou « @tous ») : JSON d'identifiants, ou null. */
export function mentionsIn(convId: number, body: string | null | undefined, senderId: number) {
  if (!body?.includes('@') || get<any>('SELECT kind FROM conversations WHERE id = ?', convId)?.kind !== 'group') return null;
  const t = body.toLowerCase();
  const hit = (name: string) => { for (let i = t.indexOf(name); i >= 0; i = t.indexOf(name, i + 1)) if (!/[\p{L}\p{N}]/u.test(t[i + name.length] ?? '')) return true; return false; };
  const people = all<any>('SELECT u.id, u.first_name, u.last_name FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = ? AND m.left_at IS NULL', convId).filter((p) => p.id !== senderId);
  const everyone = hit('@tous');
  const ids = people.filter((p) => everyone || hit(`@${p.first_name} ${p.last_name}`.toLowerCase())).map((p) => p.id);
  return ids.length ? JSON.stringify(ids) : null;
}

/** Renvoie à tous les membres la version actuelle d'un message (modifié, vote, aperçu prêt). */
export function broadcastMessage(id: number) {
  const m = loadMessage(id);
  emitToUsers(members(m.conversation_id), 'message_updated', m);
}

/** Note le premier lien du message et prépare son aperçu sans retarder l'envoi. */
export function trackLink(id: number, body: string | null | undefined) {
  const url = firstLink(body);
  run('UPDATE messages SET link_url = ? WHERE id = ?', url, id);
  if (url) void ensurePreview(url).then((fresh) => { if (fresh) broadcastMessage(id); }).catch(() => {});
}

export function loadMessage(id: number, viewer?: number) {
  return shapeMessage(get<any>(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN files f ON f.id = m.file_id AND m.deleted_at IS NULL WHERE m.id = ?`, id), viewer);
}

const msgSchema = z.object({
  body: z.string().trim().max(4000).optional().default(''),
  file_id: optId,
  reply_to_id: optId,
  client_id: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
});

interface PostInput { body: string; file_id?: number | null; reply_to_id?: number | null; client_id: string; status?: { id: number; preview: string }; forwarded?: boolean; poll?: { question: string; options: string[]; multiple: boolean; anonymous: boolean; closes_at: string | null } }

/** Enregistre un message et le diffuse. Utilisé par l'envoi classique et par la réponse à un statut. */
export function postMessage(user: AuthUser, convId: number, b: PostInput) {
  const uid = user.id;
  if (!b.body && !b.file_id) throw badRequest('Message vide');
  if (!isMember(convId, uid)) throw notFound('Conversation');
  const conv = get<any>('SELECT * FROM conversations WHERE id = ?', convId);
  const ms = members(convId);
  if (conv.kind === 'direct') {
    const other = ms.find((m) => m !== uid);
    if (other && blockedBetween(uid, other)) throw forbidden('Vous ne pouvez plus échanger avec cette personne');
  }
  // Idempotence : un renvoi (reconnexion, file hors ligne) retourne le message déjà enregistré
  const dup = get<any>('SELECT id, conversation_id FROM messages WHERE sender_id = ? AND client_id = ?', uid, b.client_id);
  if (dup) {
    if (dup.conversation_id !== convId) throw new HttpError(409, 'Identifiant de message déjà utilisé', 'conflict');
    return { msg: { ...loadMessage(dup.id), duplicate: true }, created: false };
  }
  if (b.reply_to_id && !get('SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?', b.reply_to_id, convId)) throw badRequest('Le message cité n’appartient pas à cette conversation');
  const mentions = b.forwarded ? null : mentionsIn(convId, b.body, uid);
  const id = tx(() => {
    const r = run('INSERT INTO messages(conversation_id, sender_id, body, client_id, reply_to_id, status_id, status_preview, forwarded, mentions) VALUES (?,?,?,?,?,?,?,?,?)',
      convId, uid, b.body || null, b.client_id, b.reply_to_id ?? null, b.status?.id ?? null, b.status?.preview ?? null, b.forwarded ? 1 : 0, mentions);
    if (b.poll) {
      run('INSERT INTO polls(message_id, question, multiple, anonymous, closes_at) VALUES (?,?,?,?,?)', r.id, b.poll.question, b.poll.multiple ? 1 : 0, b.poll.anonymous ? 1 : 0, b.poll.closes_at);
      b.poll.options.forEach((o, i) => run('INSERT INTO poll_options(message_id, position, label) VALUES (?,?,?)', r.id, i, o));
    }
    if (b.file_id) run('UPDATE messages SET file_id = ? WHERE id = ?', claimFile(b.file_id, user, 'chat', convId), r.id);
    run('UPDATE conversations SET last_message_at = ? WHERE id = ?', now(), convId);
    run('UPDATE conversation_members SET last_read_id = ?, last_delivered_id = ? WHERE conversation_id = ? AND user_id = ?', r.id, r.id, convId, uid);
    return r.id;
  });
  trackLink(id, b.body);
  const msg = loadMessage(id);
  emitToUsers(ms, 'message', msg);
  // Les membres connectés reçoivent le message tout de suite : accusé « reçu » immédiat
  for (const m of ms) if (m !== uid && isOnline(m)) markDelivered(m, convId);
  const sender = `${user.first_name} ${user.last_name}`;
  const hour = new Date().toISOString().slice(0, 13);
  // Une personne citée est prévenue à chaque fois, même connectée ailleurs dans l'application ; les autres, une fois par heure
  const cited: number[] = JSON.parse(mentions ?? '[]');
  if (cited.length) notify(cited, { category: 'message', title: `${sender} vous a cité dans « ${conv.title} »`, body: b.body.slice(0, 140), link: `/chat/${convId}`, dedupeKey: `mention:${id}` });
  notify(ms.filter((m) => m !== uid && !cited.includes(m) && !isOnline(m)), {
    category: 'message',
    title: conv.kind === 'group' ? `${sender} dans « ${conv.title} »` : b.status ? `${sender} a répondu à votre statut` : `Nouveau message de ${sender}`,
    body: `${b.poll ? 'Sondage : ' : ''}${b.body || 'Pièce jointe'}`.slice(0, 140),
    link: `/chat/${convId}`,
    priority: 'low',
    dedupeKey: `chat:${convId}:${hour}`,
  });
  return { msg, created: true };
}

router.post('/conversations/:id/messages', requirePerm('chat.use'), (req, res) => {
  const b = parse(msgSchema, req.body);
  const { msg, created } = postMessage(req.user!, Number(req.params.id), b);
  res.status(created ? 201 : 200).json(msg);
});

router.post('/conversations/:id/read', requirePerm('chat.use'), (req, res) => {
  const uid = req.user!.id;
  const convId = Number(req.params.id);
  const { last_id } = parse(z.object({ last_id: z.coerce.number().int().nonnegative() }), req.body);
  if (!isMember(convId, uid)) throw notFound('Conversation');
  run('UPDATE conversation_members SET last_read_id = MAX(last_read_id, ?), last_delivered_id = MAX(last_delivered_id, ?) WHERE conversation_id = ? AND user_id = ?', last_id, last_id, convId, uid);
  emitToUsers(members(convId), 'read', { conversationId: convId, userId: uid, lastReadId: last_id });
  res.json({ ok: true });
});

router.post('/conversations/:id/members', requirePerm('chat.use'), (req, res) => {
  const convId = Number(req.params.id);
  const { user_ids } = parse(z.object({ user_ids: z.array(z.coerce.number().int().positive()).min(1).max(50) }), req.body);
  const conv = get<any>('SELECT * FROM conversations WHERE id = ?', convId);
  const uid = req.user!.id;
  if (!conv || !isMember(convId, uid)) throw notFound('Conversation');
  if (conv.kind !== 'group' || !isManager(convId, uid)) throw forbidden('Seuls les responsables du groupe gèrent les membres');
  const cur = members(convId);
  const fresh = [...new Set(user_ids)].filter((id) => !cur.includes(id));
  if (cur.length + fresh.length > MAX_MEMBERS) throw badRequest(`${MAX_MEMBERS} membres au maximum dans un groupe`);
  if (fresh.some((id) => blockedBetween(uid, id))) throw forbidden('Cette personne ne peut pas être ajoutée');
  const added = fresh.filter((id) => run(`INSERT INTO conversation_members(conversation_id, user_id) SELECT ?, id FROM users WHERE id = ? AND status = 'active'
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET left_at = NULL, joined_at = ?, role = 'member', is_admin = 0`, convId, id, now()).changes);
  notify(added, { category: 'message', title: `Vous avez été ajouté au groupe « ${conv.title} »`, body: `Par ${req.user!.first_name} ${req.user!.last_name}`, link: `/chat/${convId}`, dedupeKey: `group-add:${convId}:${now().slice(0, 13)}` });
  emitToUsers(members(convId), 'conversation', { id: convId });
  res.json({ ok: true });
});

router.delete('/conversations/:id/members/:userId', requirePerm('chat.use'), (req, res) => {
  const convId = Number(req.params.id);
  const target = Number(req.params.userId);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  const group = get<any>('SELECT kind FROM conversations WHERE id = ?', convId).kind === 'group';
  if (target !== req.user!.id) {
    if (!group || !isManager(convId, req.user!.id)) throw forbidden('Seuls les responsables du groupe gèrent les membres');
    const t = get<any>('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL', convId, target);
    if (!t) throw notFound('Membre');
    if (t.role === 'owner') throw forbidden('Le créateur du groupe ne peut pas être retiré');
  }
  run('UPDATE conversation_members SET left_at = ? WHERE conversation_id = ? AND user_id = ?', now(), convId, target);
  if (group) {
    run("UPDATE conversation_members SET role = 'member', is_admin = 0 WHERE conversation_id = ? AND user_id = ?", convId, target);
    keepGroupsManaged();
  }
  run('DELETE FROM scheduled_messages WHERE conversation_id = ? AND user_id = ?', convId, target);
  removeFromGroupCall(convId, target);
  emitToUsers([...members(convId), target], 'conversation', { id: convId });
  res.json({ ok: true });
});

router.get('/search', requirePerm('chat.use'), (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.json([]);
  res.json(all(
    `SELECT m.id, m.conversation_id, m.body, m.created_at, u.first_name || ' ' || u.last_name AS sender_name, c.kind, c.title
     FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ? AND cm.left_at IS NULL
     JOIN users u ON u.id = m.sender_id JOIN conversations c ON c.id = m.conversation_id
     WHERE m.deleted_at IS NULL AND m.body LIKE ? ESCAPE '\\' ORDER BY m.id DESC LIMIT 30`,
    req.user!.id, like(q),
  ));
});

router.delete('/messages/:id', requirePerm('chat.use'), (req, res) => {
  const m = get<any>('SELECT * FROM messages WHERE id = ?', Number(req.params.id));
  if (!m || m.sender_id !== req.user!.id) throw notFound('Message');
  run('UPDATE messages SET deleted_at = ? WHERE id = ?', now(), m.id);
  run('DELETE FROM message_reactions WHERE message_id = ?', m.id);
  run('DELETE FROM message_stars WHERE message_id = ?', m.id);
  run('DELETE FROM message_reminders WHERE message_id = ?', m.id);
  const wasPinned = run('DELETE FROM message_pins WHERE message_id = ?', m.id).changes > 0;
  emitToUsers(members(m.conversation_id), 'message_deleted', { id: m.id, conversationId: m.conversation_id });
  if (wasPinned) emitToUsers(members(m.conversation_id), 'pins', { conversationId: m.conversation_id, pins: loadPins(m.conversation_id) });
  res.json({ ok: true });
});

export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/** Réagit à un message (une réaction par personne) ; la même réaction une seconde fois la retire, emoji vide aussi. */
router.put('/messages/:id/reaction', requirePerm('chat.use'), (req, res) => {
  const { emoji } = parse(z.object({ emoji: z.string().max(16) }), req.body);
  const m = get<any>('SELECT * FROM messages WHERE id = ?', Number(req.params.id));
  if (!m || !isMember(m.conversation_id, req.user!.id)) throw notFound('Message');
  if (m.deleted_at) throw badRequest('Message supprimé');
  if (emoji && !REACTIONS.includes(emoji)) throw badRequest('Réaction non proposée');
  const uid = req.user!.id;
  const cur = get<any>('SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?', m.id, uid);
  if (!emoji || cur?.emoji === emoji) run('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?', m.id, uid);
  else run('INSERT INTO message_reactions(message_id, user_id, emoji) VALUES (?,?,?) ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at', m.id, uid, emoji);
  const reactions = all('SELECT user_id, emoji FROM message_reactions WHERE message_id = ? ORDER BY created_at', m.id);
  emitToUsers(members(m.conversation_id), 'reaction', { conversationId: m.conversation_id, messageId: m.id, reactions });
  res.json({ reactions });
});

router.post('/messages/:id/report', requirePerm('chat.use'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 500) }), req.body);
  const m = get<any>('SELECT * FROM messages WHERE id = ?', Number(req.params.id));
  if (!m || !isMember(m.conversation_id, req.user!.id)) throw notFound('Message');
  const r = run("INSERT OR IGNORE INTO reports(reporter_id, entity, entity_id, reason) VALUES (?, 'message', ?, ?)", req.user!.id, m.id, reason);
  if (r.changes) {
    // Le signalement transmet volontairement le message concerné aux modérateurs, et seulement lui
    audit(req, 'chat.message_reported', 'message', m.id, null, 'warning');
    notify(usersWithPermission('moderation.handle'), { category: 'security', title: 'Message signalé dans UniChat', link: '/admin/moderation', dedupeKey: `report:msg:${m.id}` });
  }
  res.json({ ok: true });
});

router.get('/blocks', requirePerm('chat.use'), (req, res) => {
  res.json(all('SELECT b.blocked_id AS id, u.first_name, u.last_name, b.created_at FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ?', req.user!.id));
});

router.put('/blocks/:userId', requirePerm('chat.use'), (req, res) => {
  const target = Number(req.params.userId);
  const { blocked } = parse(z.object({ blocked: z.boolean() }), req.body);
  if (target === req.user!.id) throw badRequest('Action impossible');
  if (blocked) run('INSERT OR IGNORE INTO user_blocks(blocker_id, blocked_id) VALUES (?,?)', req.user!.id, target);
  else run('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', req.user!.id, target);
  audit(req, blocked ? 'chat.user_blocked' : 'chat.user_unblocked', 'user', target);
  res.json({ ok: true });
});
