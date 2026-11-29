import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, text, optText, isoDate, optId, HttpError } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { publish } from '../lib/bus.ts';
import { audit } from '../lib/audit.ts';
import { shortCode } from '../lib/security.ts';

export const router = Router();
registerFileScope('event', () => true);

const KINDS = ['conference', 'formation', 'concours', 'portes_ouvertes', 'sport', 'associatif', 'culture'] as const;

router.get('/', requirePerm('events.read'), (req, res) => {
  const scope = String(req.query.scope ?? 'upcoming');
  const kind = String(req.query.kind ?? '');
  let where = '', params: unknown[] = [];
  if (scope === 'past') { where = 'e.ends_at <= ?'; params = [now()]; }
  else if (scope === 'mine') { where = `EXISTS(SELECT 1 FROM event_registrations r WHERE r.event_id = e.id AND r.user_id = ? AND r.status != 'cancelled')`; params = [req.user!.id]; }
  else if (scope === 'organized') { where = 'e.organizer_id = ?'; params = [req.user!.id]; }
  else { where = `e.ends_at > ? AND e.status = 'published'`; params = [now()]; }
  if (kind) { where += ' AND e.kind = ?'; params.push(kind); }
  const rows = all<any>(
    `SELECT e.*, o.first_name || ' ' || o.last_name AS organizer_name,
       (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.status != 'cancelled') AS registered,
       (SELECT status FROM event_registrations r WHERE r.event_id = e.id AND r.user_id = ?) AS my_status
     FROM events e JOIN users o ON o.id = e.organizer_id WHERE ${where} ORDER BY e.starts_at ${scope === 'past' ? 'DESC' : 'ASC'} LIMIT 100`,
    req.user!.id, ...params,
  );
  res.json(rows);
});

const eventSchema = z.object({
  title: text(3, 200), description: text(10, 8000), kind: z.enum(KINDS), location: text(2, 200),
  starts_at: isoDate, ends_at: isoDate, capacity: z.coerce.number().int().positive().max(100000).nullable().optional(),
  registration_deadline: isoDate.nullable().optional(), image_file_id: optId,
});

router.post('/', requirePerm('events.organize'), (req, res) => {
  const b = parse(eventSchema, req.body);
  if (Date.parse(b.ends_at) <= Date.parse(b.starts_at)) throw badRequest('La fin doit être après le début');
  const r = run(
    'INSERT INTO events(title, description, kind, location, starts_at, ends_at, capacity, registration_deadline, organizer_id, image_file_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
    b.title, b.description, b.kind, b.location, new Date(b.starts_at).toISOString(), new Date(b.ends_at).toISOString(),
    b.capacity ?? null, b.registration_deadline ? new Date(b.registration_deadline).toISOString() : null, req.user!.id, null,
  );
  if (b.image_file_id) run('UPDATE events SET image_file_id = ? WHERE id = ?', claimFile(b.image_file_id, req.user!, 'event', r.id), r.id);
  audit(req, 'events.created', 'event', r.id);
  res.status(201).json(get('SELECT * FROM events WHERE id = ?', r.id));
});

router.get('/:id', requirePerm('events.read'), (req, res) => {
  const e = get<any>(
    `SELECT e.*, o.first_name || ' ' || o.last_name AS organizer_name,
       (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.status != 'cancelled') AS registered,
       (SELECT status FROM event_registrations r WHERE r.event_id = e.id AND r.user_id = ?) AS my_status,
       (SELECT ticket_code FROM event_registrations r WHERE r.event_id = e.id AND r.user_id = ? AND r.status != 'cancelled') AS my_ticket
     FROM events e JOIN users o ON o.id = e.organizer_id WHERE e.id = ?`, req.user!.id, req.user!.id, Number(req.params.id),
  );
  if (!e) throw notFound('Événement');
  const isOrganizer = e.organizer_id === req.user!.id || can(req.user!, 'events.organize');
  res.json({
    ...e, isOrganizer,
    participants: isOrganizer ? all('SELECT r.status, r.registered_at, r.checked_in_at, u.first_name, u.last_name, u.matricule FROM event_registrations r JOIN users u ON u.id = r.user_id WHERE r.event_id = ? ORDER BY r.registered_at', e.id) : undefined,
  });
});

router.post('/:id/register', requirePerm('events.register'), (req, res) => {
  const e = get<any>('SELECT * FROM events WHERE id = ?', Number(req.params.id));
  if (!e || e.status !== 'published') throw notFound('Événement');
  if (e.ends_at < now()) throw badRequest('Événement terminé');
  if (e.registration_deadline && e.registration_deadline < now()) throw badRequest('Les inscriptions sont closes');
  const out = tx(() => {
    const existing = get<any>('SELECT * FROM event_registrations WHERE event_id = ? AND user_id = ?', e.id, req.user!.id);
    if (existing?.status === 'registered') return { ticket: existing.ticket_code, already: true };
    if (e.capacity) {
      const count = get<any>("SELECT COUNT(*) AS n FROM event_registrations WHERE event_id = ? AND status != 'cancelled'", e.id).n;
      if (count >= e.capacity) throw new HttpError(409, 'Événement complet', 'full');
    }
    const ticket = `EV${e.id}-${shortCode(6)}`;
    if (existing) run("UPDATE event_registrations SET status = 'registered', ticket_code = ?, registered_at = ? WHERE id = ?", ticket, now(), existing.id);
    else run('INSERT INTO event_registrations(event_id, user_id, ticket_code) VALUES (?,?,?)', e.id, req.user!.id, ticket);
    return { ticket, already: false };
  });
  publish('event.registration', { eventId: e.id, userId: req.user!.id, title: e.title });
  res.json({ ok: true, ...out });
});

router.post('/:id/cancel-registration', requirePerm('events.register'), (req, res) => {
  run("UPDATE event_registrations SET status = 'cancelled' WHERE event_id = ? AND user_id = ?", Number(req.params.id), req.user!.id);
  res.json({ ok: true });
});

router.get('/:id/ticket.svg', requirePerm('events.register'), async (req, res) => {
  const reg = get<any>("SELECT * FROM event_registrations WHERE event_id = ? AND user_id = ? AND status != 'cancelled'", Number(req.params.id), req.user!.id);
  if (!reg) throw notFound('Billet');
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send(await QRCode.toString(`UCEVT:${req.params.id}:${reg.ticket_code}`, { type: 'svg', margin: 1 }));
});

router.post('/:id/check-in', requirePerm('events.organize'), (req, res) => {
  const { ticket_code } = parse(z.object({ ticket_code: text(4, 40) }), req.body);
  const e = get<any>('SELECT * FROM events WHERE id = ?', Number(req.params.id));
  if (!e) throw notFound('Événement');
  if (e.organizer_id !== req.user!.id && !can(req.user!, 'events.organize')) throw forbidden();
  const reg = get<any>("SELECT r.*, u.first_name, u.last_name FROM event_registrations r JOIN users u ON u.id = r.user_id WHERE r.event_id = ? AND r.ticket_code = ? AND r.status != 'cancelled'", e.id, ticket_code.toUpperCase().startsWith('EV') ? ticket_code.toUpperCase() : ticket_code);
  if (!reg) return res.json({ valid: false, reason: 'Billet inconnu ou annulé' });
  const already = !!reg.checked_in_at;
  if (!already) run("UPDATE event_registrations SET status = 'attended', checked_in_at = ? WHERE id = ?", now(), reg.id);
  res.json({ valid: true, already, participant: `${reg.first_name} ${reg.last_name}` });
});

router.post('/:id/cancel', requirePerm('events.organize'), (req, res) => {
  const e = get<any>('SELECT * FROM events WHERE id = ?', Number(req.params.id));
  if (!e) throw notFound('Événement');
  if (e.organizer_id !== req.user!.id && !can(req.user!, 'events.organize')) throw forbidden();
  run("UPDATE events SET status = 'cancelled' WHERE id = ?", e.id);
  audit(req, 'events.cancelled', 'event', e.id);
  publish('event.cancelled', { eventId: e.id, title: e.title });
  res.json({ ok: true });
});
