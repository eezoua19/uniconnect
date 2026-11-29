import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, can, type AuthUser } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, text, optText, optId, pageParams } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { publish } from '../lib/bus.ts';
import { audit } from '../lib/audit.ts';
import { shortCode } from '../lib/security.ts';

export const router = Router();

const STATUS = ['new', 'received', 'in_progress', 'waiting', 'resolved', 'closed'] as const;
const STATUS_LABEL: Record<string, string> = { new: 'Nouveau', received: 'Reçu', in_progress: 'En cours', waiting: 'En attente d’informations', resolved: 'Résolu', closed: 'Clôturé' };

function handles(user: AuthUser, serviceId: number) {
  if (can(user, 'support.supervise')) return true;
  return can(user, 'support.handle') && !!get('SELECT 1 FROM service_staff WHERE service_id = ? AND user_id = ?', serviceId, user.id);
}
function visibleTicket(user: AuthUser, id: number) {
  const t = get<any>('SELECT * FROM tickets WHERE id = ?', id);
  if (!t) throw notFound('Demande');
  if (t.requester_id !== user.id && !handles(user, t.service_id)) throw forbidden();
  return t;
}
registerFileScope('support', (user, ticketId) => {
  const t = get<any>('SELECT * FROM tickets WHERE id = ?', ticketId);
  return !!t && (t.requester_id === user.id || handles(user, t.service_id));
});

router.get('/services', requirePerm('support.create'), (_req, res) => {
  res.json(all('SELECT id, name, description, hours, sla_hours FROM services ORDER BY name'));
});

router.get('/', requirePerm('support.create'), (req, res) => {
  const u = req.user!;
  const { limit, offset } = pageParams(req.query, 50);
  const box = String(req.query.box ?? 'mine');
  const status = String(req.query.status ?? '');
  const handling = box === 'service' && (can(u, 'support.handle') || can(u, 'support.supervise'));
  const serviceIds = can(u, 'support.supervise') ? null : all<{ service_id: number }>('SELECT service_id FROM service_staff WHERE user_id = ?', u.id).map((r) => r.service_id);
  const rows = all(
    `SELECT t.id, t.number, t.subject, t.status, t.priority, t.created_at, t.updated_at, t.due_at, t.escalated,
       s.name AS service_name, r.first_name || ' ' || r.last_name AS requester_name, a.first_name AS assignee_first,
       (t.status NOT IN ('resolved','closed') AND t.due_at < ?) AS overdue
     FROM tickets t JOIN services s ON s.id = t.service_id JOIN users r ON r.id = t.requester_id LEFT JOIN users a ON a.id = t.assignee_id
     WHERE (CASE WHEN ? = 1 THEN (? IS NULL OR t.service_id IN (SELECT value FROM json_each(?))) ELSE t.requester_id = ? END)
       AND (? = '' OR t.status = ?) ORDER BY t.updated_at DESC LIMIT ? OFFSET ?`,
    now(), handling ? 1 : 0, serviceIds ? JSON.stringify(serviceIds) : null, serviceIds ? JSON.stringify(serviceIds) : null, u.id, status, status, limit, offset,
  );
  res.json(rows);
});

router.post('/', requirePerm('support.create'), (req, res) => {
  const b = parse(z.object({ service_id: z.coerce.number().int().positive(), subject: text(4, 160), description: text(10, 5000), priority: z.enum(['basse', 'normale', 'haute', 'urgente']).default('normale'), file_id: optId }), req.body);
  const service = get<any>('SELECT * FROM services WHERE id = ?', b.service_id);
  if (!service) throw badRequest('Service inconnu');
  const requesterPriority = b.priority === 'urgente' ? 'haute' : b.priority; // l'urgence est décidée par le service
  const number = `T-${new Date().getFullYear()}-${shortCode(5)}`;
  const due = new Date(Date.now() + (service.sla_hours ?? 72) * 3600_000).toISOString();
  const id = tx(() => {
    const r = run('INSERT INTO tickets(number, requester_id, service_id, subject, description, priority, due_at) VALUES (?,?,?,?,?,?,?)', number, req.user!.id, b.service_id, b.subject, b.description, requesterPriority, due);
    run("INSERT INTO ticket_events(ticket_id, actor_id, action) VALUES (?,?, 'Demande créée')", r.id, req.user!.id);
    if (b.file_id) {
      const fid = claimFile(b.file_id, req.user!, 'support', r.id);
      run("INSERT INTO ticket_messages(ticket_id, author_id, body, file_id) VALUES (?,?,?,?)", r.id, req.user!.id, 'Pièce jointe initiale', fid);
    }
    return r.id;
  });
  audit(req, 'support.created', 'ticket', id);
  publish('support.ticket_created', { ticketId: id, serviceId: b.service_id, number, subject: b.subject });
  res.status(201).json({ id, number });
});

router.get('/:id', requirePerm('support.create'), (req, res) => {
  const u = req.user!;
  const t = visibleTicket(u, Number(req.params.id));
  const isStaff = handles(u, t.service_id);
  const full = get<any>(
    `SELECT t.*, s.name AS service_name, r.first_name || ' ' || r.last_name AS requester_name, r.matricule, a.first_name || ' ' || a.last_name AS assignee_name
     FROM tickets t JOIN services s ON s.id = t.service_id JOIN users r ON r.id = t.requester_id LEFT JOIN users a ON a.id = t.assignee_id WHERE t.id = ?`, t.id,
  );
  const messages = all(
    `SELECT m.id, m.body, m.internal, m.created_at, u.first_name || ' ' || u.last_name AS author_name, u.id AS author_id, f.id AS file_id, f.original_name AS file_name, f.size AS file_size
     FROM ticket_messages m JOIN users u ON u.id = m.author_id LEFT JOIN files f ON f.id = m.file_id WHERE m.ticket_id = ? ${isStaff ? '' : 'AND m.internal = 0'} ORDER BY m.id`, t.id,
  );
  const events = isStaff ? all('SELECT e.action, e.details, e.at, u.first_name AS actor FROM ticket_events e JOIN users u ON u.id = e.actor_id WHERE e.ticket_id = ? ORDER BY e.id', t.id) : [];
  res.json({ ...full, isStaff, canManage: isStaff, messages, events, statusLabel: STATUS_LABEL[full.status] });
});

router.post('/:id/messages', requirePerm('support.create'), (req, res) => {
  const u = req.user!;
  const t = visibleTicket(u, Number(req.params.id));
  const isStaff = handles(u, t.service_id);
  const b = parse(z.object({ body: text(1, 5000), file_id: optId, internal: z.boolean().default(false) }), req.body);
  if (b.internal && !isStaff) throw forbidden();
  if (t.status === 'closed') throw badRequest('Cette demande est clôturée');
  const id = tx(() => {
    const r = run('INSERT INTO ticket_messages(ticket_id, author_id, body, internal) VALUES (?,?,?,?)', t.id, u.id, b.body, b.internal ? 1 : 0);
    if (b.file_id) run('UPDATE ticket_messages SET file_id = ? WHERE id = ?', claimFile(b.file_id, u, 'support', t.id), r.id);
    // Réponse du demandeur sur un ticket en attente → repasse « en cours »
    let newStatus = t.status;
    if (!b.internal && !isStaff && t.status === 'waiting') newStatus = 'in_progress';
    if (!b.internal && isStaff && t.status === 'new') newStatus = 'received';
    if (newStatus !== t.status) run('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?', newStatus, now(), t.id);
    else run('UPDATE tickets SET updated_at = ? WHERE id = ?', now(), t.id);
    return r.id;
  });
  if (!b.internal) publish('support.ticket_updated', { ticketId: t.id, requesterId: t.requester_id, number: t.number, status: t.status, actorId: u.id, message: b.body.slice(0, 140) });
  res.status(201).json({ id });
});

router.patch('/:id', requirePerm('support.handle', 'support.supervise'), (req, res) => {
  const u = req.user!;
  const t = get<any>('SELECT * FROM tickets WHERE id = ?', Number(req.params.id));
  if (!t) throw notFound('Demande');
  if (!handles(u, t.service_id)) throw forbidden();
  const b = parse(z.object({
    status: z.enum(STATUS).optional(), priority: z.enum(['basse', 'normale', 'haute', 'urgente']).optional(),
    assignee_id: optId, service_id: optId, escalate: z.boolean().optional(),
  }), req.body);
  tx(() => {
    if (b.status && b.status !== t.status) {
      run('UPDATE tickets SET status = ?, updated_at = ?, closed_at = ? WHERE id = ?', b.status, now(), ['resolved', 'closed'].includes(b.status) ? now() : null, t.id);
      run('INSERT INTO ticket_events(ticket_id, actor_id, action, details) VALUES (?,?,?,?)', t.id, u.id, 'Statut modifié', `${STATUS_LABEL[t.status]} → ${STATUS_LABEL[b.status]}`);
    }
    if (b.priority && b.priority !== t.priority) { run('UPDATE tickets SET priority = ? WHERE id = ?', b.priority, t.id); run("INSERT INTO ticket_events(ticket_id, actor_id, action, details) VALUES (?,?, 'Priorité modifiée', ?)", t.id, u.id, b.priority); }
    if (b.assignee_id !== undefined) {
      if (b.assignee_id && !get('SELECT 1 FROM service_staff WHERE service_id = ? AND user_id = ?', b.service_id ?? t.service_id, b.assignee_id)) throw badRequest('Le responsable doit appartenir au service');
      run('UPDATE tickets SET assignee_id = ? WHERE id = ?', b.assignee_id, t.id);
      run("INSERT INTO ticket_events(ticket_id, actor_id, action) VALUES (?,?, 'Affectation modifiée')", t.id, u.id);
    }
    if (b.service_id && b.service_id !== t.service_id && can(u, 'support.supervise')) {
      if (!get('SELECT 1 FROM services WHERE id = ?', b.service_id)) throw badRequest('Service inconnu');
      run('UPDATE tickets SET service_id = ?, assignee_id = NULL WHERE id = ?', b.service_id, t.id);
      run("INSERT INTO ticket_events(ticket_id, actor_id, action) VALUES (?,?, 'Transféré vers un autre service')", t.id, u.id);
    }
    if (b.escalate && can(u, 'support.supervise')) { run('UPDATE tickets SET escalated = 1, priority = ? WHERE id = ?', 'urgente', t.id); run("INSERT INTO ticket_events(ticket_id, actor_id, action) VALUES (?,?, 'Escalade')", t.id, u.id); }
  });
  audit(req, 'support.updated', 'ticket', t.id, b);
  publish('support.ticket_updated', { ticketId: t.id, requesterId: t.requester_id, number: t.number, status: b.status ?? t.status, actorId: u.id });
  res.json({ ok: true });
});

router.post('/:id/rate', requirePerm('support.create'), (req, res) => {
  const t = get<any>('SELECT * FROM tickets WHERE id = ?', Number(req.params.id));
  if (!t || t.requester_id !== req.user!.id) throw notFound('Demande');
  if (!['resolved', 'closed'].includes(t.status)) throw badRequest('Vous pourrez évaluer la demande une fois traitée');
  const b = parse(z.object({ rating: z.coerce.number().int().min(1).max(5), comment: optText(1000) }), req.body);
  run('UPDATE tickets SET rating = ?, rating_comment = ?, status = ? WHERE id = ?', b.rating, b.comment ?? null, 'closed', t.id);
  res.json({ ok: true });
});

router.get('/stats/overview', requirePerm('support.handle', 'support.supervise'), (req, res) => {
  const u = req.user!;
  const serviceIds = can(u, 'support.supervise') ? null : all<{ service_id: number }>('SELECT service_id FROM service_staff WHERE user_id = ?', u.id).map((r) => r.service_id);
  const scope = serviceIds ? `t.service_id IN (SELECT value FROM json_each('${JSON.stringify(serviceIds)}'))` : '1=1';
  res.json({
    byStatus: all(`SELECT status, COUNT(*) AS n FROM tickets t WHERE ${scope} GROUP BY status`),
    overdue: get<any>(`SELECT COUNT(*) AS n FROM tickets t WHERE ${scope} AND t.status NOT IN ('resolved','closed') AND t.due_at < ?`, now()).n,
    avgRating: get<any>(`SELECT ROUND(AVG(rating), 2) AS r FROM tickets t WHERE ${scope} AND rating IS NOT NULL`).r,
    byService: all(`SELECT s.name, COUNT(*) AS total, SUM(CASE WHEN t.status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS open FROM tickets t JOIN services s ON s.id = t.service_id WHERE ${scope} GROUP BY s.id ORDER BY total DESC`),
  });
});
