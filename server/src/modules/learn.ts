import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, requireAuth, can, type AuthUser } from '../lib/auth.ts';
import { parse, httpUrl, notFound, forbidden, badRequest, text, optText, optId, isoDate, like, bool } from '../lib/http.ts';
import { claimFile, readTextFile, registerFileScope } from '../lib/files.ts';
import { ensureLocalFile } from '../lib/cloud.ts';
import { config, aiEnabled } from '../config.ts';
import { canExtract, extractText, allowTranscription } from '../lib/gemini.ts';
import { publish } from '../lib/bus.ts';
import { audit } from '../lib/audit.ts';
import { offlineDeposit } from '../lib/offlineDeposit.ts';

export const router = Router();

/** Clause SQL de visibilité des cours (alias c). Source unique utilisée aussi par la recherche et UniAssist. */
export function courseVisibility(user: AuthUser, alias = 'c') {
  if (can(user, 'learn.manage')) return { sql: '1=1', params: [] as unknown[] };
  const published = `(${alias}.status = 'published' AND ${alias}.publish_at <= ? AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > ?))`;
  if (user.roles.includes('student')) {
    return {
      sql: `(${alias}.teacher_id = ? OR (${published} AND ${alias}.program_id = ? AND ${alias}.level_id = ? AND (${alias}.group_id IS NULL OR ${alias}.group_id = ?)))`,
      params: [user.id, now(), now(), user.program_id ?? -1, user.level_id ?? -1, user.group_id ?? -1],
    };
  }
  if (can(user, 'learn.read')) return { sql: `(${alias}.teacher_id = ? OR ${published})`, params: [user.id, now(), now()] };
  return { sql: `${alias}.teacher_id = ?`, params: [user.id] };
}

export function canSeeCourse(user: AuthUser, courseId: number) {
  const v = courseVisibility(user);
  return !!get(`SELECT 1 FROM courses c WHERE c.id = ? AND ${v.sql}`, courseId, ...v.params);
}

function ownCourse(user: AuthUser, courseId: number) {
  const c = get<any>('SELECT * FROM courses WHERE id = ?', courseId);
  if (!c) throw notFound('Cours');
  if (c.teacher_id !== user.id && !can(user, 'learn.manage')) throw forbidden('Seul l’enseignant responsable peut modifier ce cours');
  return c;
}

const resourceVisible = (alias = 'r') => `${alias}.is_current = 1 AND ${alias}.publish_at <= ? AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > ?)`;

// Accès aux fichiers pédagogiques
registerFileScope('learn', (user, resourceId) => {
  const r = get<any>('SELECT course_id, downloadable FROM course_resources WHERE id = ?', resourceId);
  return !!r && canSeeCourse(user, r.course_id);
});
registerFileScope('assignment', (user, assignmentId) => {
  const a = get<any>('SELECT course_id FROM assignments WHERE id = ?', assignmentId);
  return !!a && canSeeCourse(user, a.course_id);
});
registerFileScope('submission', (user, submissionId) => {
  const s = get<any>(
    'SELECT s.student_id, c.teacher_id FROM submissions s JOIN assignments a ON a.id = s.assignment_id JOIN courses c ON c.id = a.course_id WHERE s.id = ?',
    submissionId,
  );
  return !!s && (s.student_id === user.id || s.teacher_id === user.id || can(user, 'learn.manage'));
});

// ── Référentiels ──
router.get('/subjects', requireAuth, (req, res) => {
  const u = req.user!;
  if (u.roles.includes('student') && !can(u, 'learn.manage')) {
    return res.json(all('SELECT * FROM subjects WHERE program_id = ? AND level_id = ? ORDER BY name', u.program_id, u.level_id));
  }
  res.json(all(`SELECT s.*, p.code AS program_code, l.code AS level_code FROM subjects s JOIN programs p ON p.id = s.program_id JOIN levels l ON l.id = s.level_id ORDER BY p.code, l.ord, s.name`));
});

// ── Cours ──
router.get('/courses', requirePerm('learn.read', 'learn.publish'), (req, res) => {
  const u = req.user!;
  const v = courseVisibility(u);
  const q = String(req.query.q ?? '');
  const subject = Number(req.query.subject) || null;
  const mine = req.query.mine === '1';
  const rows = all<any>(
    `SELECT c.*, s.name AS subject_name, s.code AS subject_code, t.first_name || ' ' || t.last_name AS teacher_name,
       (SELECT COUNT(*) FROM course_resources r WHERE r.course_id = c.id AND ${resourceVisible()}) AS resource_count,
       (SELECT COUNT(*) FROM assignments a WHERE a.course_id = c.id) AS assignment_count,
       (SELECT COUNT(*) FROM submissions sb JOIN assignments a ON a.id = sb.assignment_id WHERE a.course_id = c.id AND sb.student_id = ?) AS submitted_count,
       (SELECT MIN(a.due_at) FROM assignments a WHERE a.course_id = c.id AND a.due_at > ? AND NOT EXISTS (SELECT 1 FROM submissions sb WHERE sb.assignment_id = a.id AND sb.student_id = ?)) AS next_due_at,
       (SELECT MAX(r.created_at) FROM course_resources r WHERE r.course_id = c.id) AS last_resource_at
     FROM courses c JOIN subjects s ON s.id = c.subject_id JOIN users t ON t.id = c.teacher_id
     WHERE ${v.sql} AND c.status != 'archived' AND (? = '' OR c.title LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR c.description LIKE ? ESCAPE '\\')
       AND (? IS NULL OR c.subject_id = ?) AND (? = 0 OR c.teacher_id = ?)
     ORDER BY COALESCE(last_resource_at, c.created_at) DESC LIMIT 100`,
    now(), now(), u.id, now(), u.id, ...v.params, q, like(q), like(q), like(q), subject, subject, mine ? 1 : 0, u.id,
  );
  res.json(rows);
});

const courseSchema = z.object({
  subject_id: z.coerce.number().int().positive(),
  title: text(3, 160),
  description: optText(4000),
  group_id: optId,
  semester_id: optId,
  status: z.enum(['draft', 'published']).default('published'),
  publish_at: isoDate.optional().nullable(),
  expires_at: isoDate.optional().nullable(),
});

router.post('/courses', requirePerm('learn.publish'), (req, res) => {
  const b = parse(courseSchema, req.body);
  const s = get<any>('SELECT * FROM subjects WHERE id = ?', b.subject_id);
  if (!s) throw badRequest('Matière inconnue');
  if (b.group_id) {
    const g = get<any>('SELECT * FROM class_groups WHERE id = ?', b.group_id);
    if (!g || g.program_id !== s.program_id || g.level_id !== s.level_id) throw badRequest('Le groupe ne correspond pas à la matière');
  }
  const r = run(
    `INSERT INTO courses(subject_id, teacher_id, title, description, program_id, level_id, group_id, semester_id, status, publish_at, expires_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    s.id, req.user!.id, b.title, b.description ?? null, s.program_id, s.level_id, b.group_id, b.semester_id,
    b.status, b.publish_at ? new Date(b.publish_at).toISOString() : now(), b.expires_at ? new Date(b.expires_at).toISOString() : null,
  );
  audit(req, 'learn.course_created', 'course', r.id);
  res.status(201).json(get('SELECT * FROM courses WHERE id = ?', r.id));
});

router.patch('/courses/:id', requirePerm('learn.publish', 'learn.manage'), (req, res) => {
  const c = ownCourse(req.user!, Number(req.params.id));
  const b = parse(courseSchema.partial().extend({ status: z.enum(['draft', 'published', 'archived']).optional() }), req.body);
  const fields = Object.entries(b).filter(([k, v]) => v !== undefined && k !== 'subject_id');
  if (fields.length) {
    run(`UPDATE courses SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...fields.map(([, v]) => v), now(), c.id);
  }
  audit(req, 'learn.course_updated', 'course', c.id, b);
  res.json(get('SELECT * FROM courses WHERE id = ?', c.id));
});

router.delete('/courses/:id', requirePerm('learn.publish', 'learn.manage'), (req, res) => {
  const c = ownCourse(req.user!, Number(req.params.id));
  run("UPDATE courses SET status = 'archived', updated_at = ? WHERE id = ?", now(), c.id);
  audit(req, 'learn.course_archived', 'course', c.id);
  res.json({ ok: true });
});

router.get('/courses/:id', requirePerm('learn.read', 'learn.publish'), (req, res) => {
  const u = req.user!;
  const id = Number(req.params.id);
  if (!canSeeCourse(u, id)) throw notFound('Cours');
  const c = get<any>(
    `SELECT c.*, s.name AS subject_name, s.code AS subject_code, t.first_name || ' ' || t.last_name AS teacher_name,
       p.name AS program_name, l.code AS level_code, g.name AS group_name
     FROM courses c JOIN subjects s ON s.id = c.subject_id JOIN users t ON t.id = c.teacher_id
     JOIN programs p ON p.id = c.program_id JOIN levels l ON l.id = c.level_id LEFT JOIN class_groups g ON g.id = c.group_id
     WHERE c.id = ?`,
    id,
  );
  const isOwner = c.teacher_id === u.id || can(u, 'learn.manage');
  const resources = all<any>(
    `SELECT r.id, r.kind, r.title, r.description, r.url, r.version, r.downloadable, r.publish_at, r.expires_at, r.created_at, r.replaces_id,
       f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size,
       EXISTS(SELECT 1 FROM favorites fv WHERE fv.user_id = ? AND fv.entity = 'resource' AND fv.entity_id = r.id) AS favorite,
       (SELECT COUNT(*) FROM activity_log a WHERE a.entity = 'resource' AND a.entity_id = r.id AND a.action = 'view') AS views,
       (SELECT COUNT(*) FROM activity_log a WHERE a.entity = 'resource' AND a.entity_id = r.id AND a.action = 'download') AS downloads
     FROM course_resources r LEFT JOIN files f ON f.id = r.file_id
     WHERE r.course_id = ? AND (${isOwner ? 'r.is_current = 1' : resourceVisible()}) ORDER BY r.kind, r.created_at DESC`,
    u.id, id, ...(isOwner ? [] : [now(), now()]),
  );
  const assignments = all<any>(
    `SELECT a.*, (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id) AS submission_count,
       (SELECT status FROM submissions s WHERE s.assignment_id = a.id AND s.student_id = ?) AS my_status
     FROM assignments a WHERE a.course_id = ? ORDER BY a.due_at`,
    u.id, id,
  );
  run("INSERT INTO activity_log(user_id, module, action, entity, entity_id) VALUES (?, 'learn', 'view', 'course', ?)", u.id, id);
  res.json({ ...c, canEdit: isOwner, resources: resources.map((r) => (isOwner ? r : { ...r, views: undefined, downloads: undefined })), assignments });
});

// ── Ressources (avec gestion des versions) ──
const resourceSchema = z.object({
  kind: z.enum(['cours', 'td', 'tp', 'corrige', 'support', 'lien']),
  title: text(2, 200),
  description: optText(4000),
  file_id: optId,
  url: httpUrl,
  text_content: optText(100_000),
  replaces_id: optId,
  downloadable: bool.default(true),
  publish_at: isoDate.optional().nullable(),
  expires_at: isoDate.optional().nullable(),
});

/**
 * Avec Gemini configuré, le texte des PDF et des images est transcrit après la publication (jamais bloquant) afin
 * d'alimenter la recherche et UniAssist. Échec = le document reste simplement non indexé.
 */
async function transcribeResource(resourceId: number, fileId: number) {
  if (!aiEnabled() || config.ai.provider !== 'gemini') return;
  try {
    const f = get<any>('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL', fileId);
    if (!f || !canExtract(f.mime, f.size)) return;
    if (!allowTranscription()) { console.warn('[learn] plafond quotidien de transcriptions atteint (AI_TRANSCRIBE_DAILY_MAX)'); return; }
    const t = await extractText(await ensureLocalFile(f.stored_name), f.mime);
    if (t) run('UPDATE course_resources SET text_content = ? WHERE id = ? AND text_content IS NULL', t, resourceId);
  } catch (e: any) {
    console.warn(`[learn] transcription impossible (ressource ${resourceId}) : ${e?.message}`);
  }
}

router.post('/courses/:id/resources', requirePerm('learn.publish', 'learn.manage'), (req, res) => {
  const c = ownCourse(req.user!, Number(req.params.id));
  const b = parse(resourceSchema, req.body);
  if (!b.file_id && !b.url) throw badRequest('Ajoutez un fichier ou un lien');
  const out = tx(() => {
    let version = 1;
    if (b.replaces_id) {
      const prev = get<any>('SELECT * FROM course_resources WHERE id = ? AND course_id = ?', b.replaces_id, c.id);
      if (!prev) throw badRequest('Version précédente introuvable');
      version = prev.version + 1;
      run('UPDATE course_resources SET is_current = 0 WHERE id = ?', prev.id);
    }
    const r = run(
      `INSERT INTO course_resources(course_id, kind, title, description, url, text_content, version, replaces_id, downloadable, publish_at, expires_at, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      c.id, b.kind, b.title, b.description ?? null, b.url ?? null, b.text_content ?? null, version, b.replaces_id,
      b.downloadable ? 1 : 0, b.publish_at ? new Date(b.publish_at).toISOString() : now(), b.expires_at ? new Date(b.expires_at).toISOString() : null, req.user!.id,
    );
    if (b.file_id) {
      claimFile(b.file_id, req.user!, 'learn', r.id);
      const textContent = b.text_content ?? readTextFile(b.file_id);
      run('UPDATE course_resources SET file_id = ?, text_content = ? WHERE id = ?', b.file_id, textContent, r.id);
    }
    return r.id;
  });
  audit(req, 'learn.resource_published', 'resource', out, { course: c.id, version: b.replaces_id ? 'new' : 1 });
  if (b.file_id && !b.text_content) void transcribeResource(out, b.file_id);
  if (c.status === 'published') publish('learn.resource_published', { courseId: c.id, resourceId: out, title: b.title, actorId: req.user!.id });
  res.status(201).json(get('SELECT * FROM course_resources WHERE id = ?', out));
});

router.get('/resources/:id/versions', requirePerm('learn.read', 'learn.publish'), (req, res) => {
  const r = get<any>('SELECT * FROM course_resources WHERE id = ?', Number(req.params.id));
  if (!r || !canSeeCourse(req.user!, r.course_id)) throw notFound('Ressource');
  const chain: any[] = [];
  let cur = r;
  while (cur && chain.length < 50) {
    chain.push({ id: cur.id, version: cur.version, title: cur.title, created_at: cur.created_at, file_id: cur.file_id, is_current: cur.is_current });
    cur = cur.replaces_id ? get<any>('SELECT * FROM course_resources WHERE id = ?', cur.replaces_id) : null;
  }
  res.json(chain);
});

router.delete('/resources/:id', requirePerm('learn.publish', 'learn.manage'), (req, res) => {
  const r = get<any>('SELECT * FROM course_resources WHERE id = ?', Number(req.params.id));
  if (!r) throw notFound('Ressource');
  ownCourse(req.user!, r.course_id);
  run('UPDATE course_resources SET is_current = 0, expires_at = ? WHERE id = ?', now(), r.id);
  audit(req, 'learn.resource_removed', 'resource', r.id);
  res.json({ ok: true });
});

router.post('/resources/:id/track', requirePerm('learn.read'), (req, res) => {
  const { action } = parse(z.object({ action: z.enum(['view', 'download']) }), req.body);
  const r = get<any>('SELECT * FROM course_resources WHERE id = ?', Number(req.params.id));
  if (!r || !canSeeCourse(req.user!, r.course_id)) throw notFound('Ressource');
  if (action === 'download' && !r.downloadable) throw forbidden('Ce document est en consultation seule');
  run("INSERT INTO activity_log(user_id, module, action, entity, entity_id) VALUES (?, 'learn', ?, 'resource', ?)", req.user!.id, action, r.id);
  res.json({ ok: true });
});

router.put('/resources/:id/favorite', requirePerm('learn.read'), (req, res) => {
  const { on } = parse(z.object({ on: z.boolean() }), req.body);
  const r = get<any>('SELECT * FROM course_resources WHERE id = ?', Number(req.params.id));
  if (!r || !canSeeCourse(req.user!, r.course_id)) throw notFound('Ressource');
  if (on) run("INSERT OR IGNORE INTO favorites(user_id, entity, entity_id) VALUES (?, 'resource', ?)", req.user!.id, r.id);
  else run("DELETE FROM favorites WHERE user_id = ? AND entity = 'resource' AND entity_id = ?", req.user!.id, r.id);
  res.json({ ok: true, favorite: on });
});

router.get('/library', requirePerm('learn.read'), (req, res) => {
  const u = req.user!;
  const v = courseVisibility(u);
  const q = String(req.query.q ?? '');
  const kind = String(req.query.kind ?? '');
  const favOnly = req.query.favorites === '1';
  const rows = all<any>(
    `SELECT r.id, r.kind, r.title, r.description, r.version, r.created_at, r.downloadable, r.url, c.id AS course_id, c.title AS course_title,
       s.name AS subject_name, f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size,
       EXISTS(SELECT 1 FROM favorites fv WHERE fv.user_id = ? AND fv.entity = 'resource' AND fv.entity_id = r.id) AS favorite
     FROM course_resources r JOIN courses c ON c.id = r.course_id JOIN subjects s ON s.id = c.subject_id LEFT JOIN files f ON f.id = r.file_id
     WHERE ${v.sql} AND ${resourceVisible()} AND c.status != 'archived'
       AND (? = '' OR r.title LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\' OR r.text_content LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')
       AND (? = '' OR r.kind = ?)
       AND (? = 0 OR EXISTS(SELECT 1 FROM favorites fv WHERE fv.user_id = ? AND fv.entity = 'resource' AND fv.entity_id = r.id))
     ORDER BY r.created_at DESC LIMIT 200`,
    u.id, ...v.params, now(), now(), q, like(q), like(q), like(q), like(q), kind, kind, favOnly ? 1 : 0, u.id,
  );
  res.json(rows);
});

router.get('/history', requireAuth, (req, res) => {
  res.json(all(
    `SELECT a.action, a.at, r.id AS resource_id, r.title, c.title AS course_title, c.id AS course_id
     FROM activity_log a JOIN course_resources r ON r.id = a.entity_id JOIN courses c ON c.id = r.course_id
     WHERE a.user_id = ? AND a.entity = 'resource' ORDER BY a.id DESC LIMIT 60`,
    req.user!.id,
  ));
});

// Recommandations : ressources non consultées des matières qui ont une échéance proche (devoir ou examen)
router.get('/recommendations', requirePerm('learn.read'), (req, res) => {
  const u = req.user!;
  const v = courseVisibility(u);
  const horizon = new Date(Date.now() + 21 * 86400_000).toISOString();
  const courseIds = all<{ id: number }>(`SELECT c.id FROM courses c WHERE ${v.sql} AND c.status = 'published'`, ...v.params).map((r) => r.id);
  if (!courseIds.length) return res.json([]);
  const rows = all<any>(
    `SELECT r.id, r.title, r.kind, c.id AS course_id, c.title AS course_title, s.name AS subject_name,
       (SELECT MIN(due) FROM (
          SELECT a.due_at AS due FROM assignments a WHERE a.course_id = c.id AND a.due_at > ?1 AND a.due_at < ?2
          UNION ALL
          SELECT t.starts_at FROM timetable_entries t WHERE t.subject_id = c.subject_id AND t.kind = 'EXAMEN' AND t.status != 'cancelled' AND t.starts_at > ?1 AND t.starts_at < ?2 AND t.group_id = ?3
       )) AS next_deadline
     FROM course_resources r JOIN courses c ON c.id = r.course_id JOIN subjects s ON s.id = c.subject_id
     WHERE c.id IN (SELECT value FROM json_each(?5)) AND r.is_current = 1 AND r.publish_at <= ?1
       AND NOT EXISTS (SELECT 1 FROM activity_log a WHERE a.user_id = ?4 AND a.entity = 'resource' AND a.entity_id = r.id)
     ORDER BY next_deadline IS NULL, next_deadline, r.created_at DESC LIMIT 6`,
    now(), horizon, u.group_id ?? -1, u.id, JSON.stringify(courseIds),
  );
  res.json(rows.map((r) => ({ ...r, reason: r.next_deadline ? 'Échéance proche dans cette matière' : 'Nouvelle ressource non consultée' })));
});

// ── Devoirs ──
const assignmentSchema = z.object({
  title: text(3, 200),
  instructions: optText(8000),
  due_at: isoDate,
  max_points: z.coerce.number().positive().max(1000).default(20),
  allow_late: bool.default(false),
  file_id: optId,
});

router.post('/courses/:id/assignments', requirePerm('learn.publish'), (req, res) => {
  const c = ownCourse(req.user!, Number(req.params.id));
  const b = parse(assignmentSchema, req.body);
  if (Date.parse(b.due_at) < Date.now()) throw badRequest('La date limite doit être dans le futur');
  const id = tx(() => {
    const r = run(
      'INSERT INTO assignments(course_id, title, instructions, due_at, max_points, allow_late, created_by) VALUES (?,?,?,?,?,?,?)',
      c.id, b.title, b.instructions ?? null, new Date(b.due_at).toISOString(), b.max_points, b.allow_late ? 1 : 0, req.user!.id,
    );
    if (b.file_id) run('UPDATE assignments SET file_id = ? WHERE id = ?', claimFile(b.file_id, req.user!, 'assignment', r.id), r.id);
    return r.id;
  });
  audit(req, 'learn.assignment_created', 'assignment', id);
  publish('learn.assignment_created', { courseId: c.id, assignmentId: id, title: b.title, dueAt: new Date(b.due_at).toISOString(), actorId: req.user!.id });
  res.status(201).json(get('SELECT * FROM assignments WHERE id = ?', id));
});

router.get('/assignments', requirePerm('learn.read', 'learn.publish'), (req, res) => {
  const u = req.user!;
  if (u.roles.includes('student')) {
    const v = courseVisibility(u);
    return res.json(all(
      `SELECT a.id, a.title, a.due_at, a.max_points, a.allow_late, c.id AS course_id, c.title AS course_title, s.name AS subject_name,
         sb.status AS submission_status, sb.submitted_at, sb.grade, sb.is_late
       FROM assignments a JOIN courses c ON c.id = a.course_id JOIN subjects s ON s.id = c.subject_id
       LEFT JOIN submissions sb ON sb.assignment_id = a.id AND sb.student_id = ?
       WHERE ${v.sql} AND c.status = 'published' ORDER BY a.due_at`,
      u.id, ...v.params,
    ));
  }
  res.json(all(
    `SELECT a.id, a.title, a.due_at, a.max_points, c.id AS course_id, c.title AS course_title, s.name AS subject_name,
       (SELECT COUNT(*) FROM submissions sb WHERE sb.assignment_id = a.id) AS submission_count,
       (SELECT COUNT(*) FROM submissions sb WHERE sb.assignment_id = a.id AND sb.status = 'graded') AS graded_count,
       (SELECT COUNT(*) FROM users st JOIN user_roles ur ON ur.user_id = st.id JOIN roles ro ON ro.id = ur.role_id
          WHERE ro.code = 'student' AND st.status = 'active' AND st.program_id = c.program_id AND st.level_id = c.level_id
            AND (c.group_id IS NULL OR st.group_id = c.group_id)) AS expected_count
     FROM assignments a JOIN courses c ON c.id = a.course_id JOIN subjects s ON s.id = c.subject_id
     WHERE c.teacher_id = ? OR ? ORDER BY a.due_at DESC`,
    u.id, can(u, 'learn.manage') ? 1 : 0,
  ));
});

router.get('/assignments/:id', requirePerm('learn.read', 'learn.publish'), (req, res) => {
  const u = req.user!;
  const a = get<any>(
    `SELECT a.*, c.title AS course_title, c.teacher_id, f.original_name AS file_name FROM assignments a
     JOIN courses c ON c.id = a.course_id LEFT JOIN files f ON f.id = a.file_id WHERE a.id = ?`,
    Number(req.params.id),
  );
  if (!a || !canSeeCourse(u, a.course_id)) throw notFound('Devoir');
  const isTeacher = a.teacher_id === u.id || can(u, 'learn.manage');
  const submissions = isTeacher
    ? all(
        `SELECT s.*, st.first_name, st.last_name, st.matricule, f.original_name AS file_name FROM submissions s
         JOIN users st ON st.id = s.student_id LEFT JOIN files f ON f.id = s.file_id WHERE s.assignment_id = ? ORDER BY s.submitted_at`,
        a.id,
      )
    : [];
  const mine = get(
    'SELECT s.*, f.original_name AS file_name FROM submissions s LEFT JOIN files f ON f.id = s.file_id WHERE s.assignment_id = ? AND s.student_id = ?',
    a.id, u.id,
  );
  res.json({ ...a, isTeacher, submissions, mine: mine ?? null });
});

router.post('/assignments/:id/submit', requirePerm('learn.submit'), (req, res) => {
  const u = req.user!;
  const b = parse(z.object({ file_id: z.coerce.number().int().positive(), comment: optText(2000), offline_at: z.string().datetime().optional() }), req.body);
  const a = get<any>('SELECT a.*, c.teacher_id FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = ?', Number(req.params.id));
  if (!a || !canSeeCourse(u, a.course_id)) throw notFound('Devoir');
  // Dépôt préparé sans réseau : l'heure de l'appareil compte pour le retard, dans une fenêtre limitée (elle n'est pas vérifiable)
  const offlineAt = b.offline_at ? offlineDeposit(b.offline_at, a.due_at) : null;
  const late = offlineAt !== null ? offlineAt.late : Date.now() > Date.parse(a.due_at);
  if (late && !a.allow_late) throw forbidden('La date limite est dépassée et les dépôts tardifs ne sont pas acceptés');
  const existing = get<any>('SELECT * FROM submissions WHERE assignment_id = ? AND student_id = ?', a.id, u.id);
  if (existing?.status === 'graded') throw forbidden('Ce travail a déjà été corrigé');
  const id = tx(() => {
    let sid: number;
    if (existing) {
      run('UPDATE submissions SET file_id = NULL WHERE id = ?', existing.id);
      sid = existing.id;
      run('UPDATE submissions SET comment = ?, attempt = attempt + 1, submitted_at = ?, is_late = ?, offline_at = ? WHERE id = ?', b.comment ?? null, now(), late ? 1 : 0, offlineAt?.iso ?? null, sid);
    } else {
      sid = run('INSERT INTO submissions(assignment_id, student_id, comment, is_late, offline_at) VALUES (?,?,?,?,?)', a.id, u.id, b.comment ?? null, late ? 1 : 0, offlineAt?.iso ?? null).id;
    }
    run('UPDATE submissions SET file_id = ? WHERE id = ?', claimFile(b.file_id, u, 'submission', sid), sid);
    run("INSERT INTO activity_log(user_id, module, action, entity, entity_id) VALUES (?, 'learn', 'submit', 'assignment', ?)", u.id, a.id);
    return sid;
  });
  audit(req, 'learn.submission', 'submission', id, { late });
  publish('learn.submission_received', { assignmentId: a.id, studentId: u.id, teacherId: a.teacher_id, title: a.title });
  res.status(existing ? 200 : 201).json(get('SELECT * FROM submissions WHERE id = ?', id));
});

router.post('/submissions/:id/grade', requirePerm('learn.grade', 'learn.manage'), (req, res) => {
  const b = parse(z.object({ grade: z.coerce.number().min(0), feedback: optText(4000) }), req.body);
  const s = get<any>(
    `SELECT s.*, a.max_points, a.title, a.id AS assignment_id, c.teacher_id FROM submissions s
     JOIN assignments a ON a.id = s.assignment_id JOIN courses c ON c.id = a.course_id WHERE s.id = ?`,
    Number(req.params.id),
  );
  if (!s) throw notFound('Travail');
  if (s.teacher_id !== req.user!.id && !can(req.user!, 'learn.manage')) throw forbidden();
  if (b.grade > s.max_points) throw badRequest(`La note ne peut pas dépasser ${s.max_points}`);
  run("UPDATE submissions SET grade = ?, feedback = ?, status = 'graded', graded_by = ?, graded_at = ? WHERE id = ?", b.grade, b.feedback ?? null, req.user!.id, now(), s.id);
  audit(req, 'learn.submission_graded', 'submission', s.id, { grade: b.grade });
  publish('learn.submission_graded', { submissionId: s.id, studentId: s.student_id, assignmentTitle: s.title, assignmentId: s.assignment_id });
  res.json({ ok: true });
});
