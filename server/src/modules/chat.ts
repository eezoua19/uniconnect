import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm } from '../lib/auth.ts';
import { config } from '../config.ts';
import { parse, notFound, forbidden, badRequest, text, optId, like, HttpError } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';
import { audit } from '../lib/audit.ts';
import { emitToUsers, isOnline } from '../realtime.ts';

export const router = Router();

function isMember(convId: number, userId: number) {
  return !!get('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL', convId, userId);
}
function members(convId: number) {
  return all<{ user_id: number }>('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId).map((r) => r.user_id);
}
function blockedBetween(a: number, b: number) {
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

router.get('/conversations', requirePerm('chat.use'), (req, res) => {
  const uid = req.user!.id;
  const rows = all<any>(
    `SELECT c.id, c.kind, c.title, c.context_entity, c.context_id, c.last_message_at, c.created_at, m.last_read_id,
       (SELECT COUNT(*) FROM messages x WHERE x.conversation_id = c.id AND x.id > m.last_read_id AND x.sender_id != ? AND x.deleted_at IS NULL) AS unread,
       (SELECT json_object('id', x.id, 'body', x.body, 'sender_id', x.sender_id, 'created_at', x.created_at, 'has_file', x.file_id IS NOT NULL)
          FROM messages x WHERE x.conversation_id = c.id AND x.deleted_at IS NULL ORDER BY x.id DESC LIMIT 1) AS last_message
     FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = ? AND m.left_at IS NULL
     ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 100`,
    uid, uid,
  );
  const out = rows.map((c) => {
    const people = all<any>(
      `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, u.show_online FROM conversation_members m JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = ? AND m.left_at IS NULL`, c.id,
    ).map((p) => ({ id: p.id, first_name: p.first_name, last_name: p.last_name, avatar_file_id: p.avatar_file_id, online: p.show_online ? isOnline(p.id) : null }));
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
  const rows = all<any>(
    `SELECT m.id, m.conversation_id, m.sender_id, CASE WHEN m.deleted_at IS NULL THEN m.body ELSE NULL END AS body, m.client_id, m.created_at, m.deleted_at,
       f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size
     FROM messages m LEFT JOIN files f ON f.id = m.file_id AND m.deleted_at IS NULL
     WHERE m.conversation_id = ? AND (? IS NULL OR m.id < ?) AND (? IS NULL OR m.id > ?)
     ORDER BY m.id DESC LIMIT 60`,
    convId, before, before, after, after,
  ).reverse();
  const reads = all('SELECT user_id, last_read_id FROM conversation_members WHERE conversation_id = ? AND left_at IS NULL', convId);
  res.json({ messages: rows, reads });
});

const msgSchema = z.object({
  body: z.string().trim().max(4000).optional().default(''),
  file_id: optId,
  client_id: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
});

router.post('/conversations/:id/messages', requirePerm('chat.use'), (req, res) => {
  const uid = req.user!.id;
  const convId = Number(req.params.id);
  const b = parse(msgSchema, req.body);
  if (!b.body && !b.file_id) throw badRequest('Message vide');
  if (!isMember(convId, uid)) throw notFound('Conversation');
  const conv = get<any>('SELECT * FROM conversations WHERE id = ?', convId);
  const ms = members(convId);
  if (conv.kind === 'direct') {
    const other = ms.find((m) => m !== uid);
    if (other && blockedBetween(uid, other)) throw forbidden('Vous ne pouvez plus échanger avec cette personne');
  }
  // Idempotence : un renvoi (reconnexion, file hors ligne) retourne le message déjà enregistré
  const dup = get<any>('SELECT * FROM messages WHERE sender_id = ? AND client_id = ?', uid, b.client_id);
  if (dup) {
    if (dup.conversation_id !== convId) throw new HttpError(409, 'Identifiant de message déjà utilisé', 'conflict');
    return res.json({ ...dup, duplicate: true });
  }
  const msg = tx(() => {
    const r = run('INSERT INTO messages(conversation_id, sender_id, body, client_id) VALUES (?,?,?,?)', convId, uid, b.body || null, b.client_id);
    if (b.file_id) run('UPDATE messages SET file_id = ? WHERE id = ?', claimFile(b.file_id, req.user!, 'chat', convId), r.id);
    run('UPDATE conversations SET last_message_at = ? WHERE id = ?', now(), convId);
    run('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND user_id = ?', r.id, convId, uid);
    return get<any>(
      `SELECT m.id, m.conversation_id, m.sender_id, m.body, m.client_id, m.created_at, f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size
       FROM messages m LEFT JOIN files f ON f.id = m.file_id WHERE m.id = ?`, r.id,
    );
  });
  emitToUsers(ms, 'message', msg);
  const sender = `${req.user!.first_name} ${req.user!.last_name}`;
  const hour = new Date().toISOString().slice(0, 13);
  notify(ms.filter((m) => m !== uid && !isOnline(m)), {
    category: 'message',
    title: conv.kind === 'group' ? `${sender} dans « ${conv.title} »` : `Nouveau message de ${sender}`,
    body: (b.body || 'Pièce jointe').slice(0, 140),
    link: `/chat/${convId}`,
    priority: 'low',
    dedupeKey: `chat:${convId}:${hour}`,
  });
  res.status(201).json(msg);
});

router.post('/conversations/:id/read', requirePerm('chat.use'), (req, res) => {
  const uid = req.user!.id;
  const convId = Number(req.params.id);
  const { last_id } = parse(z.object({ last_id: z.coerce.number().int().nonnegative() }), req.body);
  if (!isMember(convId, uid)) throw notFound('Conversation');
  run('UPDATE conversation_members SET last_read_id = MAX(last_read_id, ?) WHERE conversation_id = ? AND user_id = ?', last_id, convId, uid);
  emitToUsers(members(convId), 'read', { conversationId: convId, userId: uid, lastReadId: last_id });
  res.json({ ok: true });
});

router.post('/conversations/:id/members', requirePerm('chat.use'), (req, res) => {
  const convId = Number(req.params.id);
  const { user_ids } = parse(z.object({ user_ids: z.array(z.coerce.number().int().positive()).min(1).max(50) }), req.body);
  const conv = get<any>('SELECT * FROM conversations WHERE id = ?', convId);
  const me = get<any>('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL', convId, req.user!.id);
  if (!conv || !me) throw notFound('Conversation');
  if (conv.kind !== 'group' || me.role !== 'owner') throw forbidden('Seul le créateur du groupe gère les membres');
  for (const id of user_ids) {
    run(`INSERT INTO conversation_members(conversation_id, user_id) SELECT ?, id FROM users WHERE id = ? AND status = 'active'
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET left_at = NULL`, convId, id);
  }
  emitToUsers(members(convId), 'conversation', { id: convId });
  res.json({ ok: true });
});

router.delete('/conversations/:id/members/:userId', requirePerm('chat.use'), (req, res) => {
  const convId = Number(req.params.id);
  const target = Number(req.params.userId);
  const me = get<any>('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL', convId, req.user!.id);
  if (!me) throw notFound('Conversation');
  if (target !== req.user!.id && me.role !== 'owner') throw forbidden();
  run('UPDATE conversation_members SET left_at = ? WHERE conversation_id = ? AND user_id = ?', now(), convId, target);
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
  emitToUsers(members(m.conversation_id), 'message_deleted', { id: m.id, conversationId: m.conversation_id });
  res.json({ ok: true });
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
