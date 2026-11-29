import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, notFound, text, isoDate } from '../lib/http.ts';
import { courseVisibility } from './learn.ts';
import { audit } from '../lib/audit.ts';
import { notify } from '../lib/notify.ts';

export const router = Router();

// Tableau de bord personnel. Les notes ne proviennent que des résultats officiels publiés par la scolarité.
router.get('/', requirePerm('progress.own'), (req, res) => {
  const u = req.user!;
  const v = courseVisibility(u);
  const t = now();
  const assignments = all<any>(
    `SELECT a.id, a.title, a.due_at, s.name AS subject, sb.status, sb.grade, a.max_points, sb.is_late FROM assignments a
     JOIN courses c ON c.id = a.course_id JOIN subjects s ON s.id = c.subject_id LEFT JOIN submissions sb ON sb.assignment_id = a.id AND sb.student_id = ?
     WHERE ${v.sql} AND c.status = 'published' ORDER BY a.due_at DESC LIMIT 60`, u.id, ...v.params,
  );
  const upcoming = assignments.filter((a) => a.due_at > t && !a.status).sort((x, y) => x.due_at.localeCompare(y.due_at));
  const graded = assignments.filter((a) => a.status === 'graded' && a.grade != null);
  const submitted = assignments.filter((a) => a.status).length;
  const dueCount = assignments.filter((a) => a.due_at <= t).length;

  const activity = all<any>(
    `SELECT date(at) AS day, COUNT(*) AS n FROM activity_log WHERE user_id = ? AND at > ? GROUP BY date(at) ORDER BY day`,
    u.id, new Date(Date.now() - 30 * 86400_000).toISOString(),
  );
  const consulted = get<any>("SELECT COUNT(DISTINCT entity_id) AS n FROM activity_log WHERE user_id = ? AND module = 'learn' AND action = 'view'", u.id).n;
  const saved = get<any>("SELECT COUNT(*) AS n FROM favorites WHERE user_id = ? AND entity = 'resource'", u.id).n;

  const results = all<any>(
    `SELECT r.grade, s.name AS subject, sm.label AS semester, r.published_at FROM official_results r JOIN subjects s ON s.id = r.subject_id
     LEFT JOIN semesters sm ON sm.id = r.semester_id WHERE r.student_id = ? ORDER BY r.published_at DESC`, u.id,
  );

  res.json({
    summary: {
      submitted, due: dueCount, on_time: assignments.filter((a) => a.status && !a.is_late).length,
      submission_rate: dueCount ? Math.round((submitted / dueCount) * 100) : null,
      resources_consulted: consulted, resources_saved: saved,
      graded_average: graded.length ? Number((graded.reduce((s, a) => s + (a.grade / a.max_points) * 20, 0) / graded.length).toFixed(2)) : null,
    },
    upcoming: upcoming.slice(0, 6),
    recent_grades: graded.slice(0, 6).map((a) => ({ title: a.title, subject: a.subject, grade: a.grade, max: a.max_points })),
    activity_30d: activity,
    official_results: results, // résultats officiels uniquement ; pas de classement entre étudiants
  });
});

router.get('/goals', requirePerm('progress.own'), (req, res) => {
  res.json(all('SELECT * FROM goals WHERE user_id = ? ORDER BY done_at IS NOT NULL, COALESCE(target_date, created_at)', req.user!.id));
});

router.post('/goals', requirePerm('progress.own'), (req, res) => {
  const b = parse(z.object({ title: text(2, 200), target_date: isoDate.optional().nullable() }), req.body);
  const r = run('INSERT INTO goals(user_id, title, target_date) VALUES (?,?,?)', req.user!.id, b.title, b.target_date?.slice(0, 10) ?? null);
  res.status(201).json(get('SELECT * FROM goals WHERE id = ?', r.id));
});

router.patch('/goals/:id', requirePerm('progress.own'), (req, res) => {
  const g = get<any>('SELECT * FROM goals WHERE id = ? AND user_id = ?', Number(req.params.id), req.user!.id);
  if (!g) throw notFound('Objectif');
  const b = parse(z.object({ done: z.boolean().optional(), title: text(2, 200).optional(), target_date: isoDate.nullable().optional() }), req.body);
  if (b.done !== undefined) run('UPDATE goals SET done_at = ? WHERE id = ?', b.done ? now() : null, g.id);
  if (b.title) run('UPDATE goals SET title = ? WHERE id = ?', b.title, g.id);
  if (b.target_date !== undefined) run('UPDATE goals SET target_date = ? WHERE id = ?', b.target_date?.slice(0, 10) ?? null, g.id);
  res.json(get('SELECT * FROM goals WHERE id = ?', g.id));
});

router.delete('/goals/:id', requirePerm('progress.own'), (req, res) => {
  run('DELETE FROM goals WHERE id = ? AND user_id = ?', Number(req.params.id), req.user!.id);
  res.json({ ok: true });
});

// Publication de résultats officiels (scolarité) — jamais de saisie par l'étudiant
router.post('/results', requirePerm('results.publish'), (req, res) => {
  const b = parse(z.object({
    student_id: z.coerce.number().int().positive(), subject_id: z.coerce.number().int().positive(),
    semester_id: z.coerce.number().int().positive().optional(), grade: z.coerce.number().min(0).max(20),
  }), req.body);
  if (!get("SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE u.id = ? AND r.code = 'student'", b.student_id)) throw notFound('Étudiant');
  run(
    `INSERT INTO official_results(student_id, subject_id, semester_id, grade, published_by) VALUES (?,?,?,?,?)
     ON CONFLICT(student_id, subject_id, semester_id) DO UPDATE SET grade = excluded.grade, published_by = excluded.published_by, published_at = ?`,
    b.student_id, b.subject_id, b.semester_id ?? null, b.grade, req.user!.id, now(),
  );
  audit(req, 'progress.result_published', 'official_result', `${b.student_id}:${b.subject_id}`, { grade: b.grade }, 'warning');
  notify([b.student_id], { category: 'assignment', title: 'Un résultat officiel a été publié', link: '/progression' });
  res.status(201).json({ ok: true });
});
