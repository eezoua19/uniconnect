import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { requirePerm, requireAuth, can, type AuthUser } from '../lib/auth.ts';
import { parse, notFound, forbidden, text, optText, optId, isoDate, like, pageParams, bool } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { publish } from '../lib/bus.ts';
import { audit } from '../lib/audit.ts';
import { audienceStudents, notify } from '../lib/notify.ts';

export const router = Router();

registerFileScope('campus', () => true);

/** Ciblage : un étudiant ne voit que les annonces générales ou celles de sa filière/niveau/groupe. */
export function announcementVisibility(user: AuthUser, alias = 'a') {
  if (can(user, 'campus.publish')) return { sql: '1=1', params: [] as unknown[] };
  return {
    sql: `${alias}.publish_at <= ? AND (${alias}.target_program_id IS NULL OR ${alias}.target_program_id = ?)
          AND (${alias}.target_level_id IS NULL OR ${alias}.target_level_id = ?) AND (${alias}.target_group_id IS NULL OR ${alias}.target_group_id = ?)`,
    params: [now(), user.program_id ?? -1, user.level_id ?? -1, user.group_id ?? -1],
  };
}

const SELECT = `a.*, u.first_name || ' ' || u.last_name AS author_name, s.name AS service_name,
  p.code AS target_program, l.code AS target_level, g.name AS target_group`;
const JOINS = `JOIN users u ON u.id = a.author_id LEFT JOIN services s ON s.id = a.service_id
  LEFT JOIN programs p ON p.id = a.target_program_id LEFT JOIN levels l ON l.id = a.target_level_id LEFT JOIN class_groups g ON g.id = a.target_group_id`;

router.get('/announcements', requirePerm('campus.read'), (req, res) => {
  const u = req.user!;
  const v = announcementVisibility(u);
  const { limit, offset } = pageParams(req.query, 50);
  const q = String(req.query.q ?? '');
  const category = String(req.query.category ?? '');
  const archived = req.query.archived === '1' ? 1 : 0;
  const officialOnly = req.query.official === '1' ? 1 : 0;
  const scheduled = req.query.scheduled === '1' && can(u, 'campus.publish') ? 1 : 0;
  const rows = all(
    `SELECT ${SELECT} FROM announcements a ${JOINS}
     WHERE ${v.sql} AND a.archived = ? AND (a.expires_at IS NULL OR a.expires_at > ? OR ? = 1)
       AND (? = 0 OR a.publish_at > ?) AND (? = 1 OR a.publish_at <= ?)
       AND (? = '' OR a.title LIKE ? ESCAPE '\\' OR a.body LIKE ? ESCAPE '\\') AND (? = '' OR a.category = ?) AND (? = 0 OR a.is_official = 1)
     ORDER BY a.pinned DESC, a.publish_at DESC LIMIT ? OFFSET ?`,
    ...v.params, archived, now(), archived, scheduled, now(), scheduled, now(), q, like(q), like(q), category, category, officialOnly, limit, offset,
  );
  res.json(rows);
});

/** Étudiants visés par une publication (filière / niveau / groupe ; vide = tous les étudiants actifs). */
function audienceOf(a: { target_program_id: number | null; target_level_id: number | null; target_group_id: number | null }) {
  return audienceStudents({ program_id: a.target_program_id, level_id: a.target_level_id, group_id: a.target_group_id });
}

// Combien d'étudiants une cible touche-t-elle ? (aperçu avant de publier)
router.get('/announcements/audience', requirePerm('campus.publish'), (req, res) => {
  const n = (k: string) => (req.query[k] ? Number(req.query[k]) || null : null);
  res.json({ count: audienceStudents({ program_id: n('program_id'), level_id: n('level_id'), group_id: n('group_id') }).length });
});

// Mur d'annonces du tableau de bord : épinglées d'abord, puis officielles, puis les plus récentes ; avec l'état de lecture de l'utilisateur
router.get('/wall', requirePerm('campus.read'), (req, res) => {
  const u = req.user!;
  const v = announcementVisibility(u);
  res.json(all(
    `SELECT a.id, a.title, a.summary, a.category, a.is_official, a.pinned, a.requires_ack, a.publish_at, r.read_at
     FROM announcements a LEFT JOIN announcement_reads r ON r.announcement_id = a.id AND r.user_id = ?
     WHERE ${v.sql} AND a.archived = 0 AND a.publish_at <= ? AND (a.expires_at IS NULL OR a.expires_at > ?)
     ORDER BY a.pinned DESC, a.is_official DESC, a.publish_at DESC LIMIT 8`,
    u.id, ...v.params, now(), now(),
  ));
});

router.get('/announcements/:id', requirePerm('campus.read'), (req, res) => {
  const u = req.user!;
  const v = announcementVisibility(u);
  const a = get<any>(`SELECT ${SELECT} FROM announcements a ${JOINS} WHERE a.id = ? AND ${v.sql}`, Number(req.params.id), ...v.params);
  if (!a) throw notFound('Publication');
  run('UPDATE announcements SET views = views + 1 WHERE id = ?', a.id);
  const canEdit = can(u, 'campus.publish');
  // Une publication ordinaire est « lue » dès qu'on l'ouvre ; une publication à confirmer attend le bouton « J'ai lu »
  if (!canEdit && !a.requires_ack) run('INSERT OR IGNORE INTO announcement_reads(announcement_id, user_id, read_at) VALUES (?,?,?)', a.id, u.id, now());
  const mine = get<any>('SELECT read_at FROM announcement_reads WHERE announcement_id = ? AND user_id = ?', a.id, u.id);
  res.json({ ...a, canEdit, read_at: mine?.read_at ?? null });
});

// « J'ai lu » : confirmation nominative de lecture (idempotente), qui solde aussi la notification liée
router.post('/announcements/:id/read', requirePerm('campus.read'), (req, res) => {
  const u = req.user!;
  const v = announcementVisibility(u);
  const a = get<any>(`SELECT a.id FROM announcements a WHERE a.id = ? AND ${v.sql}`, Number(req.params.id), ...v.params);
  if (!a) throw notFound('Publication');
  run('INSERT OR IGNORE INTO announcement_reads(announcement_id, user_id, read_at) VALUES (?,?,?)', a.id, u.id, now());
  run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND dedupe_key = ? AND read_at IS NULL', now(), u.id, `ann:${a.id}`);
  res.json({ ok: true, read_at: get<any>('SELECT read_at FROM announcement_reads WHERE announcement_id = ? AND user_id = ?', a.id, u.id).read_at });
});

// Suivi des lectures (personnel qui publie) : lus / total et étudiants qui n'ont pas encore lu
router.get('/announcements/:id/reads', requirePerm('campus.publish'), (req, res) => {
  const a = get<any>('SELECT id, requires_ack, target_program_id, target_level_id, target_group_id FROM announcements WHERE id = ?', Number(req.params.id));
  if (!a) throw notFound('Publication');
  const ids = audienceOf(a);
  const readSet = new Set(all<{ user_id: number }>('SELECT user_id FROM announcement_reads WHERE announcement_id = ?', a.id).map((r) => r.user_id));
  const pendingIds = ids.filter((id) => !readSet.has(id));
  const pending = pendingIds.length ? all<any>(
    `SELECT u.id, u.first_name || ' ' || u.last_name AS name, g.name AS group_name FROM users u LEFT JOIN class_groups g ON g.id = u.group_id
     WHERE u.id IN (${pendingIds.slice(0, 200).map(() => '?').join(',')}) ORDER BY u.last_name, u.first_name`, ...pendingIds.slice(0, 200)) : [];
  res.json({ requires_ack: !!a.requires_ack, total: ids.length, read: ids.length - pendingIds.length, pending, truncated: pendingIds.length > 200 });
});

// Rapport de diffusion : ce qui est réellement parti. « Appareils » = destinataires ayant au moins un appareil abonné aux notifications ; les autres
// reçoivent la publication dans l'application (et par e-mail s'ils l'ont choisi), jamais en notification d'appareil.
router.get('/announcements/:id/delivery', requirePerm('campus.publish'), (req, res) => {
  const a = get<any>('SELECT id, publish_at, notified_at, archived, target_program_id, target_level_id, target_group_id FROM announcements WHERE id = ?', Number(req.params.id));
  if (!a) throw notFound('Publication');
  const ids = audienceOf(a);
  const sent = !a.archived && a.publish_at <= now();
  const n = get<any>(
    `SELECT COUNT(*) AS created, SUM(pushed_at IS NOT NULL) AS pushed, SUM(emailed_at IS NOT NULL) AS emailed FROM notifications WHERE dedupe_key = ?`, `ann:${a.id}`,
  );
  const devices = ids.length ? get<any>(`SELECT COUNT(DISTINCT user_id) AS n FROM push_subscriptions WHERE user_id IN (${ids.map(() => '?').join(',')})`, ...ids).n : 0;
  res.json({
    state: a.archived ? 'archived' : sent ? 'sent' : 'scheduled', publish_at: a.publish_at, audience: ids.length,
    notified: n.created ?? 0, pushed: n.pushed ?? 0, emailed: n.emailed ?? 0, with_device: devices,
    opened: get<any>('SELECT COUNT(*) AS n FROM announcement_reads WHERE announcement_id = ?', a.id).n,   // étudiants qui ont réellement ouvert la publication
  });
});

// Relance : une notification de rappel par jour aux étudiants qui n'ont pas encore lu
router.post('/announcements/:id/remind', requirePerm('campus.publish'), (req, res) => {
  const a = get<any>('SELECT id, title, target_program_id, target_level_id, target_group_id, archived FROM announcements WHERE id = ?', Number(req.params.id));
  if (!a || a.archived) throw notFound('Publication');
  const readSet = new Set(all<{ user_id: number }>('SELECT user_id FROM announcement_reads WHERE announcement_id = ?', a.id).map((r) => r.user_id));
  const pending = audienceOf(a).filter((id) => !readSet.has(id));
  notify(pending, { category: 'campus', title: `Rappel : ${a.title}`, body: 'Merci de lire cette publication et de confirmer votre lecture.', link: `/campus/${a.id}`, priority: 'high', dedupeKey: `annr:${a.id}:${now().slice(0, 10)}` });
  audit(req, 'campus.reminded', 'announcement', a.id, { recipients: pending.length });
  res.json({ reminded: pending.length });
});

const annSchema = z.object({
  title: text(4, 200),
  summary: optText(300),
  body: text(10, 20000),
  category: z.enum(['actualite', 'annonce', 'communique', 'examen', 'inscription', 'evenement']),
  is_official: bool.default(false),
  pinned: bool.default(false),
  service_id: optId,
  image_file_id: optId,
  publish_at: isoDate.optional().nullable(),
  expires_at: isoDate.optional().nullable(),
  target_program_id: optId,
  target_level_id: optId,
  target_group_id: optId,
  requires_ack: bool.default(false),
});

router.post('/announcements', requirePerm('campus.publish'), (req, res) => {
  const b = parse(annSchema, req.body);
  if (b.is_official && !can(req.user!, 'campus.official')) throw forbidden('Vous ne pouvez pas publier de communication officielle');
  const publishAt = b.publish_at ? new Date(b.publish_at).toISOString() : now();
  const r = run(
    `INSERT INTO announcements(title, summary, body, category, is_official, pinned, author_id, service_id, publish_at, expires_at, target_program_id, target_level_id, target_group_id, requires_ack)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    b.title, b.summary ?? null, b.body, b.category, b.is_official ? 1 : 0, b.pinned ? 1 : 0, req.user!.id, b.service_id, publishAt,
    b.expires_at ? new Date(b.expires_at).toISOString() : null, b.target_program_id, b.target_level_id, b.target_group_id, b.requires_ack ? 1 : 0,
  );
  if (b.image_file_id) run('UPDATE announcements SET image_file_id = ? WHERE id = ?', claimFile(b.image_file_id, req.user!, 'campus', r.id), r.id);
  audit(req, 'campus.published', 'announcement', r.id, { official: b.is_official, scheduled: publishAt > now() });
  // Publication immédiate → notification ciblée ; publication programmée → le planificateur s'en charge
  if (publishAt <= now()) publish('campus.announcement_published', { announcementId: r.id });
  res.status(201).json(get('SELECT * FROM announcements WHERE id = ?', r.id));
});

// Indicateur facultatif d'une modification : absent = inchangé (le schéma de création, lui, les met à faux par défaut)
const optFlag = z.preprocess((v) => (v === undefined ? undefined : v === true || v === 'true' || v === 1 || v === '1' || v === 'on'), z.boolean().optional());
const patchSchema = annSchema.omit({ is_official: true, pinned: true, requires_ack: true }).partial()
  .extend({ is_official: optFlag, pinned: optFlag, requires_ack: optFlag, archived: z.boolean().optional() });

router.patch('/announcements/:id', requirePerm('campus.publish'), (req, res) => {
  const a = get<any>('SELECT * FROM announcements WHERE id = ?', Number(req.params.id));
  if (!a) throw notFound('Publication');
  const b = parse(patchSchema, req.body);
  if ((b.is_official || a.is_official) && !can(req.user!, 'campus.official')) throw forbidden('Seuls les responsables habilités modifient une communication officielle');
  const fields = Object.entries(b).filter(([k, v]) => v !== undefined && k !== 'image_file_id');
  if (fields.length) {
    run(`UPDATE announcements SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      ...fields.map(([k, v]) => (k.endsWith('_at') && v ? new Date(v as string).toISOString() : v)), now(), a.id);
  }
  audit(req, 'campus.updated', 'announcement', a.id, b);
  res.json(get('SELECT * FROM announcements WHERE id = ?', a.id));
});

router.get('/stats', requirePerm('campus.publish'), (_req, res) => {
  res.json({
    byCategory: all("SELECT category, COUNT(*) AS count, SUM(views) AS views FROM announcements WHERE archived = 0 GROUP BY category"),
    top: all('SELECT id, title, views, publish_at FROM announcements ORDER BY views DESC LIMIT 5'),
    scheduled: get<any>('SELECT COUNT(*) AS n FROM announcements WHERE publish_at > ?', now()).n,
  });
});

// ── Calendrier universitaire ──
router.get('/calendar', requirePerm('campus.read'), (req, res) => {
  const u = req.user!;
  const all_ = can(u, 'academic.manage');
  res.json(all(
    `SELECT c.*, ay.label AS academic_year, p.code AS target_program, l.code AS target_level FROM academic_calendar c
     JOIN academic_years ay ON ay.id = c.academic_year_id LEFT JOIN programs p ON p.id = c.target_program_id LEFT JOIN levels l ON l.id = c.target_level_id
     WHERE (? = 1 OR ((c.target_program_id IS NULL OR c.target_program_id = ?) AND (c.target_level_id IS NULL OR c.target_level_id = ?)))
     ORDER BY c.starts_on`,
    all_ ? 1 : 0, u.program_id ?? -1, u.level_id ?? -1,
  ));
});

router.post('/calendar', requirePerm('academic.manage'), (req, res) => {
  const b = parse(z.object({
    title: text(3, 160), kind: z.enum(['examen', 'inscription', 'vacances', 'rentree', 'deliberation', 'autre']),
    starts_on: isoDate, ends_on: isoDate, description: optText(2000), target_program_id: optId, target_level_id: optId,
  }), req.body);
  const year = get<any>('SELECT id FROM academic_years WHERE is_current = 1');
  const r = run(
    'INSERT INTO academic_calendar(academic_year_id, title, kind, starts_on, ends_on, description, target_program_id, target_level_id, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
    year.id, b.title, b.kind, b.starts_on.slice(0, 10), b.ends_on.slice(0, 10), b.description ?? null, b.target_program_id, b.target_level_id, req.user!.id,
  );
  audit(req, 'campus.calendar_added', 'calendar', r.id);
  res.status(201).json(get('SELECT * FROM academic_calendar WHERE id = ?', r.id));
});

// ── Organisation et services (présentation publique interne) ──
router.get('/directory', requireAuth, (_req, res) => {
  res.json({
    faculties: all('SELECT * FROM faculties ORDER BY name'),
    departments: all('SELECT d.*, f.name AS faculty_name FROM departments d JOIN faculties f ON f.id = d.faculty_id ORDER BY d.name'),
    programs: all('SELECT p.*, d.name AS department_name FROM programs p JOIN departments d ON d.id = p.department_id ORDER BY p.name'),
    services: all('SELECT s.*, b.name AS building_name FROM services s LEFT JOIN map_buildings b ON b.id = s.building_id ORDER BY s.name'),
  });
});
