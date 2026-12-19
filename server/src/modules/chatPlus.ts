import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { can, loadPermissions, requirePerm, type AuthUser } from '../lib/auth.ts';
import { badRequest, forbidden, HttpError, like, notFound, parse, text } from '../lib/http.ts';
import { claimFile, copyFileTo, removeFiles } from '../lib/files.ts';
import { notify } from '../lib/notify.ts';
import { emitToUsers } from '../realtime.ts';
import { blockedBetween, broadcastMessage, isManager, isMember, keepGroupsManaged, loadMessage, loadPins, members, mentionsIn, postMessage, trackLink } from './chat.ts';

/** Messagerie, suite : sondages, épinglés, recherche dans une conversation, modification, transfert, favoris, messages programmés, fichiers partagés, gestion des groupes, rappels. */
export const router = Router();
router.use(requirePerm('chat.use'));

const EDIT_MS = 60 * 60_000;        // un message se modifie pendant une heure
const MAX_PINS = 5, MAX_SCHEDULED = 20, MAX_FORWARD = 5, MAX_REMINDERS = 50, YEAR_MS = 366 * 86400_000;
const clientId = z.string().min(8).max(40).regex(/^[A-Za-z0-9_-]+$/);

/** Message existant, non supprimé, dans une conversation dont la personne est membre ; sinon « introuvable », sans en dire plus. */
function messageFor(req: { params: any; user?: AuthUser }) {
  const m = get<any>('SELECT * FROM messages WHERE id = ?', Number(req.params.id));
  if (!m || !isMember(m.conversation_id, req.user!.id)) throw notFound('Message');
  if (m.deleted_at) throw badRequest('Message supprimé');
  return m;
}
/** Dans une conversation privée bloquée, on ne peut plus rien changer. */
function assertOpen(convId: number, uid: number) {
  if (get<any>('SELECT kind FROM conversations WHERE id = ?', convId)?.kind !== 'direct') return;
  const other = members(convId).find((m) => m !== uid);
  if (other && blockedBetween(uid, other)) throw forbidden('Vous ne pouvez plus échanger avec cette personne');
}
const isCallLog = (m: any) => m.client_id.startsWith('call-');

// ── Modifier ──
router.patch('/messages/:id', (req, res) => {
  const { body } = parse(z.object({ body: text(1, 4000) }), req.body);
  const m = messageFor(req);
  if (m.sender_id !== req.user!.id) throw forbidden('Vous ne pouvez modifier que vos messages');
  if (isCallLog(m) || m.forwarded || m.file_id || get('SELECT 1 FROM polls WHERE message_id = ?', m.id)) throw badRequest('Ce message ne peut pas être modifié');
  if (Date.now() - Date.parse(m.created_at) > EDIT_MS) throw badRequest('Un message se modifie pendant une heure après l’envoi');
  assertOpen(m.conversation_id, req.user!.id);
  if (body !== m.body) {
    run('UPDATE messages SET body = ?, edited_at = ?, mentions = ? WHERE id = ?', body, now(), mentionsIn(m.conversation_id, body, req.user!.id), m.id);
    trackLink(m.id, body);
    broadcastMessage(m.id);
  }
  res.json(loadMessage(m.id));
});

// ── Transférer ──
router.post('/messages/:id/forward', async (req, res) => {
  const b = parse(z.object({ conversation_ids: z.array(z.coerce.number().int().positive()).min(1).max(MAX_FORWARD), client_id: clientId }), req.body);
  const m = messageFor(req);
  const uid = req.user!.id;
  if (isCallLog(m) || get('SELECT 1 FROM polls WHERE message_id = ?', m.id)) throw badRequest('Ce message ne peut pas être transféré');
  const ids = [...new Set(b.conversation_ids)];
  // tout est vérifié avant le premier envoi : pas de transfert à moitié fait
  for (const id of ids) { if (!isMember(id, uid)) throw notFound('Conversation'); assertOpen(id, uid); }
  const sent = [];
  for (const id of ids) {
    const key = `fwd-${b.client_id}-${id}`;
    const done = get<any>('SELECT id FROM messages WHERE sender_id = ? AND client_id = ?', uid, key);   // renvoi de la même demande
    if (done) { sent.push(loadMessage(done.id)); continue; }
    const file = m.file_id ? await copyFileTo(m.file_id, req.user!, 'chat') : null;   // chaque conversation a sa copie : les droits d'accès restent séparés
    sent.push(postMessage(req.user!, id, { body: m.body ?? '', file_id: file, client_id: key, forwarded: true }).msg);
  }
  res.status(201).json(sent);
});

// ── Épingler ──
router.put('/messages/:id/pin', (req, res) => {
  const { pinned } = parse(z.object({ pinned: z.boolean() }), req.body);
  const m = messageFor(req);
  assertOpen(m.conversation_id, req.user!.id);
  if (pinned) {
    const cur = all<{ message_id: number }>('SELECT message_id FROM message_pins WHERE conversation_id = ?', m.conversation_id);
    if (!cur.some((p) => p.message_id === m.id) && cur.length >= MAX_PINS) throw badRequest(`${MAX_PINS} messages épinglés au maximum : retirez-en un d’abord`);
    run('INSERT OR IGNORE INTO message_pins(message_id, conversation_id, pinned_by) VALUES (?,?,?)', m.id, m.conversation_id, req.user!.id);
  } else run('DELETE FROM message_pins WHERE message_id = ?', m.id);
  const pins = loadPins(m.conversation_id);
  emitToUsers(members(m.conversation_id), 'pins', { conversationId: m.conversation_id, pins });
  res.json({ pins });
});

// ── Favoris (visibles par soi seul) ──
router.put('/messages/:id/star', (req, res) => {
  const { starred } = parse(z.object({ starred: z.boolean() }), req.body);
  const m = messageFor(req);
  if (starred) run('INSERT OR IGNORE INTO message_stars(user_id, message_id) VALUES (?,?)', req.user!.id, m.id);
  else run('DELETE FROM message_stars WHERE user_id = ? AND message_id = ?', req.user!.id, m.id);
  res.json({ starred });
});
router.get('/starred', (req, res) => {
  const uid = req.user!.id;
  res.json(all(
    `SELECT m.id, m.conversation_id, m.body, m.created_at, m.sender_id, f.original_name AS file_name, f.mime AS file_mime, u.first_name || ' ' || u.last_name AS sender_name, c.kind,
       COALESCE(c.title, (SELECT o.first_name || ' ' || o.last_name FROM conversation_members x JOIN users o ON o.id = x.user_id WHERE x.conversation_id = c.id AND x.user_id != ? LIMIT 1)) AS title
     FROM message_stars s JOIN messages m ON m.id = s.message_id AND m.deleted_at IS NULL
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = s.user_id AND cm.left_at IS NULL
     JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.id = m.sender_id LEFT JOIN files f ON f.id = m.file_id
     WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 200`, uid, uid,
  ));
});

// ── Chercher dans une conversation ──
router.get('/conversations/:id/search', (req, res) => {
  const convId = Number(req.params.id);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  const q = String(req.query.q ?? '').trim().slice(0, 100);
  if (q.length < 2) return res.json([]);
  res.json(all(
    `SELECT m.id, m.sender_id, substr(m.body, 1, 300) AS body, m.created_at FROM messages m
     WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.body LIKE ? ESCAPE '\\' ORDER BY m.id DESC LIMIT 100`, convId, like(q),
  ));
});

// ── Sondages (dans un groupe ; les votes sont visibles des membres) ──
router.post('/conversations/:id/polls', (req, res) => {
  const convId = Number(req.params.id);
  const b = parse(z.object({ question: text(3, 300), options: z.array(text(1, 100)).min(2).max(10), multiple: z.boolean().default(false),
    anonymous: z.boolean().default(false), closes_at: z.iso.datetime({ offset: true }).nullish(), client_id: clientId }), req.body);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  if (get<any>('SELECT kind FROM conversations WHERE id = ?', convId).kind !== 'group') throw badRequest('Les sondages se font dans un groupe');
  const options = b.options.map((o) => o.trim());
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw badRequest('Deux choix sont identiques');
  const end = b.closes_at ? Date.parse(b.closes_at) : null;
  if (end && end < Date.now() + 30_000) throw badRequest('Choisissez une date de fin à venir');
  if (end && end > Date.now() + YEAR_MS) throw badRequest('Un sondage dure un an au maximum');
  const { msg, created } = postMessage(req.user!, convId, { body: b.question, client_id: b.client_id, poll: { question: b.question, options, multiple: b.multiple, anonymous: b.anonymous, closes_at: end ? new Date(end).toISOString() : null } });
  res.status(created ? 201 : 200).json(msg);
});
function pollFor(req: { params: any; user?: AuthUser }) {
  const m = messageFor(req);
  const poll = get<any>('SELECT * FROM polls WHERE message_id = ?', m.id);
  if (!poll) throw notFound('Sondage');
  return { m, poll };
}
router.put('/messages/:id/vote', (req, res) => {
  const { option_ids } = parse(z.object({ option_ids: z.array(z.coerce.number().int().positive()).max(10) }), req.body);
  const { m, poll } = pollFor(req);
  if (poll.closed_at || (poll.closes_at && poll.closes_at <= now())) throw badRequest('Ce sondage est terminé');
  const ids = [...new Set(option_ids)];
  if (!poll.multiple && ids.length > 1) throw badRequest('Un seul choix est possible');
  const valid = all<{ id: number }>('SELECT id FROM poll_options WHERE message_id = ?', m.id).map((o) => o.id);
  if (ids.some((i) => !valid.includes(i))) throw badRequest('Choix inconnu');
  tx(() => {
    run('DELETE FROM poll_votes WHERE user_id = ? AND option_id IN (SELECT id FROM poll_options WHERE message_id = ?)', req.user!.id, m.id);
    for (const i of ids) run('INSERT INTO poll_votes(option_id, user_id) VALUES (?,?)', i, req.user!.id);
  });
  broadcastMessage(m.id);
  const own = loadMessage(m.id, req.user!.id);
  emitToUsers([req.user!.id], 'message_updated', own);   // ses autres appareils voient aussi son choix
  res.json(own);
});
router.post('/messages/:id/poll/close', (req, res) => {
  const { m } = pollFor(req);
  if (m.sender_id !== req.user!.id) throw forbidden('Seule la personne qui a créé le sondage peut le terminer');
  run('UPDATE polls SET closed_at = COALESCE(closed_at, ?) WHERE message_id = ?', now(), m.id);
  broadcastMessage(m.id);
  res.json(loadMessage(m.id, req.user!.id));
});
/** Termine les sondages arrivés à leur date de fin et prévient la personne qui les a créés. */
export function closeDuePolls(nowIso = now()) {
  const due = all<any>('SELECT p.message_id, p.question, m.sender_id, m.conversation_id, m.deleted_at FROM polls p JOIN messages m ON m.id = p.message_id WHERE p.closed_at IS NULL AND p.closes_at <= ? LIMIT 200', nowIso);
  for (const p of due) {
    run('UPDATE polls SET closed_at = closes_at WHERE message_id = ?', p.message_id);
    if (p.deleted_at) continue;
    broadcastMessage(p.message_id);
    if (isMember(p.conversation_id, p.sender_id)) notify([p.sender_id], { category: 'message', title: 'Votre sondage est terminé', body: p.question.slice(0, 140), link: `/chat/${p.conversation_id}?m=${p.message_id}`, dedupeKey: `poll-end:${p.message_id}` });
  }
  return due.length;
}

// ── Fichiers partagés dans une conversation (photos, documents, liens) ──
const SHARED = {
  photos: "f.mime LIKE 'image/%'",
  documents: "f.id IS NOT NULL AND f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'audio/%'",
  links: "(m.body LIKE '%http://%' OR m.body LIKE '%https://%')",
};
router.get('/conversations/:id/shared', (req, res) => {
  const convId = Number(req.params.id);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  const { kind, before } = parse(z.object({ kind: z.enum(['photos', 'documents', 'links']), before: z.coerce.number().int().positive().optional() }), req.query);
  const rows = all<any>(
    `SELECT m.id, m.sender_id, m.created_at, CASE WHEN ? = 'links' THEN m.body END AS body, f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size
     FROM messages m LEFT JOIN files f ON f.id = m.file_id AND f.deleted_at IS NULL
     WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND (? IS NULL OR m.id < ?) AND ${SHARED[kind]} ORDER BY m.id DESC LIMIT 31`, kind, convId, before ?? null, before ?? null);
  res.json({ items: rows.slice(0, 30), more: rows.length > 30 });
});

// ── Groupe : nom, photo, responsables ──
function managedGroup(req: { params: any; user?: AuthUser }) {
  const conv = get<any>('SELECT * FROM conversations WHERE id = ?', Number(req.params.id));
  if (!conv || !isMember(conv.id, req.user!.id)) throw notFound('Conversation');
  if (conv.kind !== 'group' || !isManager(conv.id, req.user!.id)) throw forbidden('Seuls les responsables gèrent le groupe');
  return conv;
}
router.patch('/conversations/:id', (req, res) => {
  const b = parse(z.object({ title: text(2, 80).optional(), avatar_file_id: z.number().int().positive().nullable().optional() }), req.body);
  const conv = managedGroup(req);
  if (b.avatar_file_id !== undefined && b.avatar_file_id !== conv.avatar_file_id) {
    if (b.avatar_file_id) {
      const f = get<any>('SELECT mime, scope_id FROM files WHERE id = ?', b.avatar_file_id);
      // une image déjà envoyée dans un message ne sert pas de photo : la remplacer l'effacerait aussi de la discussion
      if (!f?.mime.startsWith('image/') || f.scope_id) throw badRequest('Choisissez une image PNG, JPEG ou WebP');
      claimFile(b.avatar_file_id, req.user!, 'chat', conv.id);
    }
    run('UPDATE conversations SET avatar_file_id = ? WHERE id = ?', b.avatar_file_id, conv.id);
    if (conv.avatar_file_id) removeFiles([conv.avatar_file_id]);
  }
  if (b.title) run('UPDATE conversations SET title = ? WHERE id = ?', b.title, conv.id);
  emitToUsers(members(conv.id), 'conversation', { id: conv.id });
  res.json({ ok: true });
});
router.put('/conversations/:id/members/:userId/admin', (req, res) => {
  const { admin } = parse(z.object({ admin: z.boolean() }), req.body);
  const conv = managedGroup(req);
  const target = Number(req.params.userId);
  const t = get<any>('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL', conv.id, target);
  if (!t) throw notFound('Membre');
  if (t.role === 'owner') throw badRequest('Le créateur du groupe en est toujours responsable');
  run('UPDATE conversation_members SET is_admin = ? WHERE conversation_id = ? AND user_id = ?', admin ? 1 : 0, conv.id, target);
  keepGroupsManaged();
  emitToUsers(members(conv.id), 'conversation', { id: conv.id });
  res.json({ ok: true });
});

// ── Rappels créés depuis un message (visibles par soi seul) ──
router.put('/messages/:id/reminder', (req, res) => {
  const { remind_at } = parse(z.object({ remind_at: z.iso.datetime({ offset: true }) }), req.body);
  const m = messageFor(req);
  const uid = req.user!.id, at = Date.parse(remind_at);
  if (at < Date.now() + 30_000) throw badRequest('Choisissez une heure à venir');
  if (at > Date.now() + YEAR_MS) throw badRequest('Un rappel se prévoit au plus un an à l’avance');
  if (!get('SELECT 1 FROM message_reminders WHERE user_id = ? AND message_id = ?', uid, m.id) && get<any>('SELECT COUNT(*) AS n FROM message_reminders WHERE user_id = ?', uid).n >= MAX_REMINDERS) throw badRequest(`${MAX_REMINDERS} rappels au maximum`);
  const iso = new Date(at).toISOString();
  run('INSERT INTO message_reminders(user_id, message_id, remind_at) VALUES (?,?,?) ON CONFLICT(user_id, message_id) DO UPDATE SET remind_at = excluded.remind_at', uid, m.id, iso);
  res.json({ message_id: m.id, remind_at: iso });
});
router.delete('/messages/:id/reminder', (req, res) => {
  if (!run('DELETE FROM message_reminders WHERE user_id = ? AND message_id = ?', req.user!.id, Number(req.params.id)).changes) throw notFound('Rappel');
  res.json({ ok: true });
});
router.get('/reminders', (req, res) => {
  res.json(all(
    `SELECT r.message_id, r.remind_at, m.conversation_id, m.body, f.mime AS file_mime FROM message_reminders r JOIN messages m ON m.id = r.message_id AND m.deleted_at IS NULL
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = r.user_id AND cm.left_at IS NULL
     LEFT JOIN files f ON f.id = m.file_id WHERE r.user_id = ? ORDER BY r.remind_at`, req.user!.id,
  ));
});
/** Envoie les rappels dont l'heure est venue, si la personne a toujours accès à la conversation. */
export function sendReminders(nowIso = now()) {
  let sent = 0;
  for (const r of all<any>('SELECT r.id, r.user_id, r.remind_at, m.id AS message_id, m.body, m.conversation_id, m.deleted_at FROM message_reminders r JOIN messages m ON m.id = r.message_id WHERE r.remind_at <= ? ORDER BY r.remind_at LIMIT 200', nowIso)) {
    if (!r.deleted_at && isMember(r.conversation_id, r.user_id)) {
      notify([r.user_id], { category: 'message', priority: 'high', title: 'Rappel', body: (r.body ?? 'Pièce jointe').slice(0, 140), link: `/chat/${r.conversation_id}?m=${r.message_id}`, dedupeKey: `reminder:${r.message_id}:${r.remind_at}` });
      sent++;
    }
    run('DELETE FROM message_reminders WHERE id = ?', r.id);
  }
  return sent;
}

// ── Messages programmés ──
router.get('/conversations/:id/scheduled', (req, res) => {
  const convId = Number(req.params.id);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  res.json(all('SELECT id, body, send_at FROM scheduled_messages WHERE user_id = ? AND conversation_id = ? ORDER BY send_at', req.user!.id, convId));
});
router.post('/conversations/:id/scheduled', (req, res) => {
  const convId = Number(req.params.id);
  const b = parse(z.object({ body: text(1, 4000), send_at: z.iso.datetime({ offset: true }) }), req.body);
  if (!isMember(convId, req.user!.id)) throw notFound('Conversation');
  assertOpen(convId, req.user!.id);
  const at = Date.parse(b.send_at);
  if (at < Date.now() + 30_000) throw badRequest('Choisissez une heure à venir');
  if (at > Date.now() + 366 * 86400_000) throw badRequest('Un message se programme au plus un an à l’avance');
  if (get<any>('SELECT COUNT(*) AS n FROM scheduled_messages WHERE user_id = ?', req.user!.id).n >= MAX_SCHEDULED) throw badRequest(`${MAX_SCHEDULED} messages programmés au maximum`);
  const r = run('INSERT INTO scheduled_messages(conversation_id, user_id, body, send_at) VALUES (?,?,?,?)', convId, req.user!.id, b.body, new Date(at).toISOString());
  res.status(201).json({ id: r.id, body: b.body, send_at: new Date(at).toISOString() });
});
router.delete('/scheduled/:id', (req, res) => {
  if (!run('DELETE FROM scheduled_messages WHERE id = ? AND user_id = ?', Number(req.params.id), req.user!.id).changes) throw notFound('Message programmé');
  res.json({ ok: true });
});

/** Envoie les messages dont l'heure est venue. Les droits sont revérifiés à l'envoi : compte actif, toujours membre, pas bloqué. */
export function sendScheduled(nowIso = now()) {
  let sent = 0;
  for (const s of all<any>('SELECT * FROM scheduled_messages WHERE send_at <= ? ORDER BY send_at LIMIT 200', nowIso)) {
    const u = get<any>("SELECT id, first_name, last_name FROM users WHERE id = ? AND status = 'active'", s.user_id);
    if (u) {
      const user = { ...u, permissions: loadPermissions(u.id).perms } as AuthUser;
      try {
        if (!can(user, 'chat.use')) throw forbidden('Vous n’avez plus accès à la messagerie');
        postMessage(user, s.conversation_id, { body: s.body, client_id: `sched-${s.id}-${Date.parse(s.created_at)}` });
        sent++;
      } catch (e) {
        if (!(e instanceof HttpError)) { console.error('[message programmé]', e); continue; }   // panne passagère : nouvel essai au prochain passage
        notify([u.id], { category: 'message', title: 'Un message programmé n’a pas été envoyé', body: e.message, link: '/chat', dedupeKey: `sched:${s.id}:${s.created_at}` });
      }
    }
    run('DELETE FROM scheduled_messages WHERE id = ?', s.id);
  }
  return sent;
}
