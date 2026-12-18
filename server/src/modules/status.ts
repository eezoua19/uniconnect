import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx } from '../db.ts';
import { requirePerm } from '../lib/auth.ts';
import { parse, notFound, badRequest, forbidden, optId, text, HttpError } from '../lib/http.ts';
import { claimFile, registerFileScope, removeFiles } from '../lib/files.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';
import { audit } from '../lib/audit.ts';
import { emitToUsers } from '../realtime.ts';
import { blockedBetween, openDirectConversation, postMessage } from './chat.ts';

/**
 * Statuts (« stories ») : un texte sur fond coloré ou une photo, visible 24 h.
 * Public : les contacts (personnes avec qui l'on a une conversation privée), ou en plus toute sa promo (même filière et niveau).
 * Le blocage, dans un sens ou dans l'autre, masque toujours les statuts.
 */
export const router = Router();

export const STATUS_TTL_MS = 24 * 3600_000;
export const STATUS_BACKGROUNDS = ['marial', 'nuit', 'ambre', 'vert', 'corail', 'violet'] as const;
const MAX_ACTIVE = 30;

const nowIso = () => new Date().toISOString();

/**
 * « owner » considère « other » comme un contact seulement s'il l'a choisi : il a ouvert la conversation privée ou y a écrit.
 * Sans cela, il suffirait d'ouvrir une conversation vide avec quelqu'un pour voir ses statuts.
 */
const CHOSEN = `(c.created_by = owner.user_id OR EXISTS (SELECT 1 FROM messages msg WHERE msg.conversation_id = c.id AND msg.sender_id = owner.user_id))`;
const PAIRS = `FROM conversations c
   JOIN conversation_members owner ON owner.conversation_id = c.id AND owner.left_at IS NULL
   JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id != owner.user_id AND other.left_at IS NULL
 WHERE c.kind = 'direct' AND ${CHOSEN}`;

/** Les contacts de cet auteur : ceux qui peuvent voir ses statuts « contacts ». */
function contactIds(authorId: number) {
  return all<{ id: number }>(`SELECT DISTINCT other.user_id AS id ${PAIRS} AND owner.user_id = ?`, authorId).map((r) => r.id);
}

/** Les auteurs qui comptent « viewerId » parmi leurs contacts. */
function authorsSharingWith(viewerId: number) {
  return all<{ id: number }>(`SELECT DISTINCT owner.user_id AS id ${PAIRS} AND other.user_id = ?`, viewerId).map((r) => r.id);
}

function promoIds(userId: number) {
  return all<{ id: number }>(
    `SELECT o.id FROM users me JOIN users o ON o.program_id = me.program_id AND o.level_id = me.level_id AND o.id != me.id AND o.status = 'active'
     WHERE me.id = ? AND me.program_id IS NOT NULL AND me.level_id IS NOT NULL`, userId,
  ).map((r) => r.id);
}

/** Qui peut voir un statut publié par `authorId` avec ce public. */
export function statusAudience(authorId: number, audience: 'contacts' | 'promo') {
  const ids = new Set(contactIds(authorId));
  if (audience === 'promo') for (const id of promoIds(authorId)) ids.add(id);
  return [...ids].filter((id) => !blockedBetween(authorId, id));
}

export function canSeeStatus(viewerId: number, s: { user_id: number; audience: string; expires_at: string }) {
  if (s.user_id === viewerId) return true;
  if (s.expires_at <= nowIso()) return false;
  if (blockedBetween(viewerId, s.user_id)) return false;
  if (contactIds(s.user_id).includes(viewerId)) return true;
  return s.audience === 'promo' && promoIds(s.user_id).includes(viewerId);
}

registerFileScope('status', (user, statusId) => {
  const s = get<any>('SELECT user_id, audience, expires_at FROM statuses WHERE id = ?', statusId);
  return !!s && canSeeStatus(user.id, s);
});

const COLS = 's.id, s.user_id, s.kind, s.body, s.bg, s.file_id, s.audience, s.created_at, s.expires_at';

router.get('/', requirePerm('chat.use'), (req, res) => {
  const uid = req.user!.id;
  const t = nowIso();
  const mine = all<any>(
    `SELECT ${COLS}, (SELECT COUNT(*) FROM status_views v WHERE v.status_id = s.id) AS view_count
     FROM statuses s WHERE s.user_id = ? AND s.expires_at > ? ORDER BY s.id`, uid, t,
  );
  // Candidats : statuts actifs des contacts et de la promo, puis filtre fin (public choisi, blocage)
  const contacts = new Set(authorsSharingWith(uid));
  const promo = new Set(promoIds(uid));
  const authors = [...new Set([...contacts, ...promo])];
  const rows = authors.length ? all<any>(
    `SELECT ${COLS}, u.first_name, u.last_name, u.avatar_file_id,
       EXISTS (SELECT 1 FROM status_views v WHERE v.status_id = s.id AND v.viewer_id = ?) AS seen
     FROM statuses s JOIN users u ON u.id = s.user_id AND u.status = 'active'
     WHERE s.expires_at > ? AND s.user_id IN (SELECT value FROM json_each(?)) ORDER BY s.id`,
    uid, t, JSON.stringify(authors),
  ) : [];
  const byUser = new Map<number, any>();
  for (const r of rows) {
    // Un statut « promo » est visible des contacts et de la promo ; un statut « contacts » seulement des contacts de l'auteur
    if (!(r.audience === 'promo' || contacts.has(r.user_id))) continue;
    if (blockedBetween(uid, r.user_id)) continue;
    const g = byUser.get(r.user_id) ?? { user: { id: r.user_id, first_name: r.first_name, last_name: r.last_name, avatar_file_id: r.avatar_file_id }, statuses: [] as any[] };
    g.statuses.push({ id: r.id, user_id: r.user_id, kind: r.kind, body: r.body, bg: r.bg, file_id: r.file_id, created_at: r.created_at, expires_at: r.expires_at, seen: !!r.seen });
    byUser.set(r.user_id, g);
  }
  const feed = [...byUser.values()].map((g) => ({ ...g, all_seen: g.statuses.every((s: any) => s.seen), last_at: g.statuses.at(-1).created_at }));
  // Non vus d'abord, puis du plus récent au plus ancien
  feed.sort((a, b) => Number(a.all_seen) - Number(b.all_seen) || b.last_at.localeCompare(a.last_at));
  res.json({ mine, feed });
});

const createSchema = z.object({
  kind: z.enum(['text', 'image']),
  body: z.string().trim().max(700).optional().default(''),
  bg: z.enum(STATUS_BACKGROUNDS).optional().default('marial'),
  file_id: optId,
  audience: z.enum(['contacts', 'promo']).optional().default('contacts'),
});

router.post('/', requirePerm('chat.use'), (req, res) => {
  const b = parse(createSchema, req.body);
  const u = req.user!;
  if (b.kind === 'text' && !b.body) throw badRequest('Écrivez quelque chose pour votre statut');
  if (b.kind === 'image' && !b.file_id) throw badRequest('Choisissez une photo');
  if (b.kind === 'text' && b.file_id) throw badRequest('Un statut texte ne porte pas de photo');
  const active = get<any>('SELECT COUNT(*) AS n FROM statuses WHERE user_id = ? AND expires_at > ?', u.id, nowIso()).n;
  if (active >= MAX_ACTIVE) throw new HttpError(429, `Vous avez déjà ${MAX_ACTIVE} statuts en ligne`, 'too_many');
  const expires = new Date(Date.now() + STATUS_TTL_MS).toISOString();
  const id = tx(() => {
    const r = run('INSERT INTO statuses(user_id, kind, body, bg, audience, expires_at) VALUES (?,?,?,?,?,?)', u.id, b.kind, b.body || null, b.bg, b.audience, expires);
    if (b.file_id) {
      const f = get<any>('SELECT mime FROM files WHERE id = ?', b.file_id);
      if (!f?.mime?.startsWith('image/')) throw badRequest('Seules les images sont acceptées');
      run('UPDATE statuses SET file_id = ? WHERE id = ?', claimFile(b.file_id, u, 'status', r.id), r.id);
    }
    return r.id;
  });
  emitToUsers([u.id, ...statusAudience(u.id, b.audience)], 'status', { userId: u.id });
  res.status(201).json(get(`SELECT ${COLS} FROM statuses s WHERE s.id = ?`, id));
});

function visibleStatus(viewerId: number, id: number) {
  const s = get<any>(`SELECT ${COLS} FROM statuses s WHERE s.id = ?`, id);
  if (!s || !canSeeStatus(viewerId, s)) throw notFound('Statut');
  return s;
}

router.post('/:id/view', requirePerm('chat.use'), (req, res) => {
  const s = visibleStatus(req.user!.id, Number(req.params.id));
  if (s.user_id !== req.user!.id) {
    const r = run('INSERT OR IGNORE INTO status_views(status_id, viewer_id) VALUES (?,?)', s.id, req.user!.id);
    if (r.changes) emitToUsers([s.user_id], 'status_view', { statusId: s.id });
  }
  res.json({ ok: true });
});

/** Liste des personnes qui ont vu un statut : réservée à son auteur. */
router.get('/:id/views', requirePerm('chat.use'), (req, res) => {
  const s = get<any>('SELECT user_id FROM statuses WHERE id = ?', Number(req.params.id));
  if (!s || s.user_id !== req.user!.id) throw notFound('Statut');
  res.json(all(
    `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, v.viewed_at FROM status_views v JOIN users u ON u.id = v.viewer_id
     WHERE v.status_id = ? ORDER BY v.viewed_at DESC`, Number(req.params.id),
  ));
});

router.delete('/:id', requirePerm('chat.use'), (req, res) => {
  const s = get<any>('SELECT * FROM statuses WHERE id = ?', Number(req.params.id));
  if (!s || s.user_id !== req.user!.id) throw notFound('Statut');
  removeStatuses([s.id]);
  emitToUsers([s.user_id, ...statusAudience(s.user_id, s.audience)], 'status', { userId: s.user_id });
  res.json({ ok: true });
});

/** Répondre à un statut : message privé à son auteur, avec un extrait du statut. */
router.post('/:id/reply', requirePerm('chat.use'), (req, res) => {
  const u = req.user!;
  const b = parse(z.object({ body: text(1, 2000), client_id: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/) }), req.body);
  const s = visibleStatus(u.id, Number(req.params.id));
  if (s.user_id === u.id) throw badRequest('Impossible de répondre à votre propre statut');
  const convId = openDirectConversation(u.id, s.user_id);
  const preview = s.kind === 'image' ? `📷 ${s.body ?? 'Photo'}` : String(s.body);
  const { msg, created } = postMessage(u, convId, { body: b.body, client_id: b.client_id, status: { id: s.id, preview: preview.slice(0, 160) } });
  res.status(created ? 201 : 200).json({ conversation_id: convId, message: msg });
});

router.post('/:id/report', requirePerm('chat.use'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 500) }), req.body);
  const s = visibleStatus(req.user!.id, Number(req.params.id));
  if (s.user_id === req.user!.id) throw forbidden();
  const r = run("INSERT OR IGNORE INTO reports(reporter_id, entity, entity_id, reason) VALUES (?, 'status', ?, ?)", req.user!.id, s.id, reason);
  if (r.changes) {
    audit(req, 'status.reported', 'status', s.id, null, 'warning');
    notify(usersWithPermission('moderation.handle'), { category: 'security', title: 'Statut signalé', link: '/admin/moderation', dedupeKey: `report:status:${s.id}` });
  }
  res.json({ ok: true });
});

/** Supprime des statuts et leurs photos (rien n'est conservé après expiration). */
export function removeStatuses(ids: number[]) {
  if (!ids.length) return 0;
  const list = JSON.stringify(ids);
  const files = all<{ file_id: number }>('SELECT file_id FROM statuses WHERE id IN (SELECT value FROM json_each(?)) AND file_id IS NOT NULL', list).map((r) => r.file_id);
  const n = run('DELETE FROM statuses WHERE id IN (SELECT value FROM json_each(?))', list).changes;
  removeFiles(files);
  return n;
}

/** Purge des statuts expirés (appelée par le planificateur). */
export function purgeStatuses(nowMs = Date.now()) {
  const ids = all<{ id: number }>('SELECT id FROM statuses WHERE expires_at <= ?', new Date(nowMs).toISOString()).map((r) => r.id);
  return removeStatuses(ids);
}
