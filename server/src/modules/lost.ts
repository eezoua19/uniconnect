import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, text, optId, isoDate, like, pageParams } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { publish } from '../lib/bus.ts';
import { audit } from '../lib/audit.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';
import { openDirectConversation } from './chat.ts';
import { matchLostFound } from '../lib/lostMatch.ts';

export const router = Router();

export const LOST_CATEGORIES = ['Carte et documents', 'Électronique', 'Clés', 'Vêtements', 'Sacs', 'Livres et cahiers', 'Bijoux et accessoires', 'Autre'];
const STATUS_FLOW: Record<string, string[]> = {
  lost: ['found', 'claim', 'recovered', 'closed'],
  found: ['claim', 'recovered', 'closed'],
  claim: ['recovered', 'found', 'lost', 'closed'],
  recovered: ['closed'],
  closed: [],
};

registerFileScope('lost', (user, itemId) => {
  const i = get<any>('SELECT hidden FROM lost_items WHERE id = ?', itemId);
  return !!i && (!i.hidden || can(user, 'lost.moderate'));
});

// Les coordonnées du déclarant ne sont jamais exposées : le contact passe par UniChat.
const PUBLIC_COLUMNS = `i.id, i.kind, i.status, i.title, i.description, i.category, i.location, i.occurred_on, i.photo_file_id,
  i.created_at, i.updated_at, i.closed_at, i.hidden, i.reporter_id, u.first_name AS reporter_first_name`;

router.get('/meta', requirePerm('lost.declare'), (_req, res) => res.json({ categories: LOST_CATEGORIES }));

router.get('/', requirePerm('lost.declare'), (req, res) => {
  const u = req.user!;
  const { limit, offset } = pageParams(req.query, 60);
  const q = String(req.query.q ?? '');
  const kind = String(req.query.kind ?? '');
  const status = String(req.query.status ?? 'active');
  const category = String(req.query.category ?? '');
  const mine = req.query.mine === '1';
  const moderator = can(u, 'lost.moderate');
  const rows = all<any>(
    `SELECT ${PUBLIC_COLUMNS},
       (SELECT COUNT(*) FROM reports r WHERE r.entity = 'lost_item' AND r.entity_id = i.id AND r.status = 'open') AS open_reports
     FROM lost_items i JOIN users u ON u.id = i.reporter_id
     WHERE (i.hidden = 0 OR ? OR i.reporter_id = ?)
       AND (? = '' OR i.title LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\' OR i.location LIKE ? ESCAPE '\\')
       AND (? = '' OR i.kind = ?) AND (? = '' OR i.category = ?)
       AND (CASE ? WHEN 'active' THEN i.status NOT IN ('recovered','closed') WHEN 'all' THEN 1 ELSE i.status = ? END)
       AND (? = 0 OR i.reporter_id = ?)
     ORDER BY i.created_at DESC LIMIT ? OFFSET ?`,
    moderator ? 1 : 0, u.id, q, like(q), like(q), like(q), kind, kind, category, category, status, status, mine ? 1 : 0, u.id, limit, offset,
  );
  res.json(rows.map((r) => ({ ...r, mine: r.reporter_id === u.id, open_reports: moderator ? r.open_reports : undefined })));
});

const itemSchema = z.object({
  kind: z.enum(['lost', 'found']),
  title: text(3, 120),
  description: text(10, 2000),
  category: z.enum(LOST_CATEGORIES as [string, ...string[]]),
  location: text(2, 160),
  occurred_on: isoDate,
  photo_file_id: optId,
});

router.post('/', requirePerm('lost.declare'), (req, res) => {
  const b = parse(itemSchema, req.body);
  if (Date.parse(b.occurred_on) > Date.now() + 86400_000) throw badRequest('La date ne peut pas être dans le futur');
  const id = tx(() => {
    const r = run(
      'INSERT INTO lost_items(kind, status, title, description, category, location, occurred_on, reporter_id) VALUES (?,?,?,?,?,?,?,?)',
      b.kind, b.kind, b.title, b.description, b.category, b.location, b.occurred_on.slice(0, 10), req.user!.id,
    );
    if (b.photo_file_id) run('UPDATE lost_items SET photo_file_id = ? WHERE id = ?', claimFile(b.photo_file_id, req.user!, 'lost', r.id), r.id);
    run('INSERT INTO lost_item_events(item_id, actor_id, to_status, note) VALUES (?,?,?,?)', r.id, req.user!.id, b.kind, 'Déclaration');
    return r.id;
  });
  audit(req, 'lost.declared', 'lost_item', id);
  try { matchLostFound(id); } catch (e) { console.error('[lost] rapprochement en échec', e); }   // ne bloque jamais la déclaration
  res.status(201).json(get(`SELECT ${PUBLIC_COLUMNS} FROM lost_items i JOIN users u ON u.id = i.reporter_id WHERE i.id = ?`, id));
});

router.get('/:id', requirePerm('lost.declare'), (req, res) => {
  const u = req.user!;
  const i = get<any>(`SELECT ${PUBLIC_COLUMNS} FROM lost_items i JOIN users u ON u.id = i.reporter_id WHERE i.id = ?`, Number(req.params.id));
  if (!i || (i.hidden && i.reporter_id !== u.id && !can(u, 'lost.moderate'))) throw notFound('Déclaration');
  const events = all(
    `SELECT e.from_status, e.to_status, e.note, e.at, a.first_name AS actor_first_name FROM lost_item_events e
     JOIN users a ON a.id = e.actor_id WHERE e.item_id = ? ORDER BY e.at`,
    i.id,
  );
  res.json({ ...i, mine: i.reporter_id === u.id, canModerate: can(u, 'lost.moderate'), events, transitions: STATUS_FLOW[i.status] });
});

router.patch('/:id/status', requirePerm('lost.declare'), (req, res) => {
  const u = req.user!;
  const b = parse(z.object({ status: z.enum(['lost', 'found', 'claim', 'recovered', 'closed']), note: z.string().trim().max(500).optional() }), req.body);
  const i = get<any>('SELECT * FROM lost_items WHERE id = ?', Number(req.params.id));
  if (!i) throw notFound('Déclaration');
  const isOwner = i.reporter_id === u.id;
  // Toute personne peut signaler une réclamation ; seuls le déclarant ou un modérateur changent les autres statuts
  if (!isOwner && !can(u, 'lost.moderate') && b.status !== 'claim') throw forbidden('Seul le déclarant peut modifier ce statut');
  if (!STATUS_FLOW[i.status].includes(b.status)) throw badRequest('Transition de statut impossible');
  tx(() => {
    run('UPDATE lost_items SET status = ?, updated_at = ?, closed_at = ? WHERE id = ?', b.status, now(), b.status === 'closed' ? now() : null, i.id);
    run('INSERT INTO lost_item_events(item_id, actor_id, from_status, to_status, note) VALUES (?,?,?,?,?)', i.id, u.id, i.status, b.status, b.note ?? null);
  });
  audit(req, 'lost.status_changed', 'lost_item', i.id, { from: i.status, to: b.status });
  publish('lost.status_changed', { itemId: i.id, reporterId: i.reporter_id, status: b.status, title: i.title, actorId: u.id });
  res.json({ ok: true });
});

// Contact du déclarant via UniChat (conversation contextualisée, sans exposer d'e-mail ni de téléphone)
router.post('/:id/contact', requirePerm('lost.declare'), (req, res) => {
  const u = req.user!;
  const i = get<any>('SELECT * FROM lost_items WHERE id = ? AND hidden = 0', Number(req.params.id));
  if (!i) throw notFound('Déclaration');
  if (i.reporter_id === u.id) throw badRequest('Vous êtes le déclarant de cet objet');
  const conversationId = openDirectConversation(u.id, i.reporter_id, { entity: 'lost_item', id: i.id });
  res.json({ conversationId });
});

router.post('/:id/report', requirePerm('lost.declare'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 500) }), req.body);
  const i = get<any>('SELECT * FROM lost_items WHERE id = ?', Number(req.params.id));
  if (!i) throw notFound('Déclaration');
  const r = run("INSERT OR IGNORE INTO reports(reporter_id, entity, entity_id, reason) VALUES (?, 'lost_item', ?, ?)", req.user!.id, i.id, reason);
  if (r.changes) {
    notify(usersWithPermission('moderation.handle'), { category: 'lost', title: 'Nouvelle déclaration signalée', body: i.title, link: `/admin/moderation`, dedupeKey: `report:lost:${i.id}` });
    audit(req, 'lost.reported', 'lost_item', i.id);
  }
  res.json({ ok: true, alreadyReported: !r.changes });
});

router.patch('/:id/visibility', requirePerm('lost.moderate'), (req, res) => {
  const { hidden } = parse(z.object({ hidden: z.boolean() }), req.body);
  const i = get<any>('SELECT * FROM lost_items WHERE id = ?', Number(req.params.id));
  if (!i) throw notFound('Déclaration');
  run('UPDATE lost_items SET hidden = ?, updated_at = ? WHERE id = ?', hidden ? 1 : 0, now(), i.id);
  audit(req, hidden ? 'lost.hidden' : 'lost.restored', 'lost_item', i.id, null, 'warning');
  res.json({ ok: true });
});
