import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, can, type AuthUser } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, conflict, isoDate, optText, text } from '../lib/http.ts';
import { publish } from '../lib/bus.ts';
import { audit } from '../lib/audit.ts';
import { parseCsv, norm } from '../lib/csv.ts';

export const router = Router();

const SELECT = `t.*, s.name AS subject_name, s.code AS subject_code, r.code AS room_code, r.name AS room_name, r.building_id,
  u.first_name || ' ' || u.last_name AS teacher_name, g.name AS group_name, p.code AS program_code, l.code AS level_code`;
const JOINS = `JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id JOIN users u ON u.id = t.teacher_id
  JOIN class_groups g ON g.id = t.group_id JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id`;

/**
 * Département d'un secrétariat : il ne gère que les emplois du temps des filières de son département.
 * null = aucune limite (administration, super administration, ou permission accordée individuellement).
 */
export function managedDepartment(user: AuthUser): number | null {
  if (user.roles.includes('admin') || user.roles.includes('superadmin')) return null;
  if (user.roles.includes('secretary')) return user.department_id ?? -1;
  return null;
}

function groupDepartment(groupId: number): number | null {
  return get<any>('SELECT p.department_id FROM class_groups g JOIN programs p ON p.id = g.program_id WHERE g.id = ?', groupId)?.department_id ?? null;
}

/** Refuse toute action d'un secrétariat sur un groupe d'un autre département. */
function assertGroupManaged(user: AuthUser, groupId: number) {
  const dep = managedDepartment(user);
  if (dep !== null && groupDepartment(groupId) !== dep) throw forbidden('Ce groupe ne relève pas de votre département');
}

/** Périmètre consultable : groupe de l'étudiant, cours de l'enseignant, tout pour les gestionnaires (leur département pour un secrétariat). */
function scope(user: AuthUser, q: any) {
  const groupId = Number(q.group_id) || null;
  const teacherId = Number(q.teacher_id) || null;
  const roomId = Number(q.room_id) || null;
  if (can(user, 'planning.manage')) {
    const dep = managedDepartment(user);
    return { sql: '(? IS NULL OR t.group_id = ?) AND (? IS NULL OR t.teacher_id = ?) AND (? IS NULL OR t.room_id = ?) AND (? IS NULL OR p.department_id = ?)', params: [groupId, groupId, teacherId, teacherId, roomId, roomId, dep, dep] };
  }
  if (user.roles.includes('teacher')) {
    if (groupId) {
      const teaches = get('SELECT 1 FROM timetable_entries WHERE teacher_id = ? AND group_id = ? LIMIT 1', user.id, groupId);
      if (!teaches) throw forbidden('Vous n’intervenez pas dans ce groupe');
      return { sql: 't.group_id = ?', params: [groupId] };
    }
    return { sql: 't.teacher_id = ?', params: [user.id] };
  }
  return { sql: 't.group_id = ?', params: [user.group_id ?? -1] };
}

router.get('/', requirePerm('planning.read'), (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)).toISOString() : new Date(Date.now() - 7 * 86400_000).toISOString();
  const to = req.query.to ? new Date(String(req.query.to)).toISOString() : new Date(Date.now() + 35 * 86400_000).toISOString();
  const sc = scope(req.user!, req.query);
  res.json({
    entries: all(`SELECT ${SELECT} FROM timetable_entries t ${JOINS} WHERE ${sc.sql} AND t.starts_at < ? AND t.ends_at > ? ORDER BY t.starts_at`, ...sc.params, to, from),
    syncedAt: now(),
  });
});

router.get('/exams', requirePerm('planning.read'), (req, res) => {
  const sc = scope(req.user!, {});
  res.json(all(`SELECT ${SELECT} FROM timetable_entries t ${JOINS} WHERE ${sc.sql} AND t.kind = 'EXAMEN' AND t.ends_at > ? ORDER BY t.starts_at LIMIT 30`, ...sc.params, now()));
});

router.get('/refs', requirePerm('planning.manage'), (req, res) => {
  const dep = managedDepartment(req.user!);
  res.json({
    department: dep === null ? null : get('SELECT id, code, name FROM departments WHERE id = ?', dep) ?? null,
    rooms: all('SELECT * FROM rooms ORDER BY code'),
    subjects: all('SELECT s.*, p.code AS program_code, l.code AS level_code FROM subjects s JOIN programs p ON p.id = s.program_id JOIN levels l ON l.id = s.level_id WHERE (? IS NULL OR p.department_id = ?) ORDER BY s.name', dep, dep),
    groups: all(`SELECT g.*, p.code AS program_code, l.code AS level_code FROM class_groups g JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id
                 JOIN academic_years ay ON ay.id = g.academic_year_id WHERE ay.is_current = 1 AND (? IS NULL OR p.department_id = ?) ORDER BY p.code, l.ord, g.name`, dep, dep),
    teachers: all(`SELECT u.id, u.first_name, u.last_name, u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
                   WHERE r.code = 'teacher' AND u.status = 'active' ORDER BY u.last_name`),
  });
});

const entrySchema = z.object({
  subject_id: z.coerce.number().int().positive(),
  teacher_id: z.coerce.number().int().positive(),
  room_id: z.coerce.number().int().positive(),
  group_id: z.coerce.number().int().positive(),
  kind: z.enum(['CM', 'TD', 'TP', 'EXAMEN']),
  starts_at: isoDate,
  ends_at: isoDate,
  note: optText(500),
});

/** Conflits : même salle, même enseignant ou même groupe sur un créneau qui se chevauche. */
export function findConflicts(e: { room_id: number; teacher_id: number; group_id: number; starts_at: string; ends_at: string }, excludeId?: number | number[]) {
  const ignored = [excludeId ?? -1].flat();
  return all<any>(
    `SELECT ${SELECT},
       CASE WHEN t.room_id = ? THEN 'salle' WHEN t.teacher_id = ? THEN 'enseignant' ELSE 'groupe' END AS conflict_on
     FROM timetable_entries t ${JOINS}
     WHERE t.status != 'cancelled' AND t.id NOT IN (${ignored.map(() => '?').join(',')}) AND t.starts_at < ? AND t.ends_at > ?
       AND (t.room_id = ? OR t.teacher_id = ? OR t.group_id = ?)`,
    e.room_id, e.teacher_id, ...ignored, e.ends_at, e.starts_at, e.room_id, e.teacher_id, e.group_id,
  );
}

function validateEntry(b: z.infer<typeof entrySchema>) {
  const start = new Date(b.starts_at).toISOString();
  const end = new Date(b.ends_at).toISOString();
  if (end <= start) throw badRequest('La fin doit être postérieure au début');
  if (Date.parse(end) - Date.parse(start) > 8 * 3600_000) throw badRequest('Un créneau ne peut pas dépasser 8 heures');
  const subject = get<any>('SELECT * FROM subjects WHERE id = ?', b.subject_id);
  const group = get<any>('SELECT * FROM class_groups WHERE id = ?', b.group_id);
  const room = get<any>('SELECT * FROM rooms WHERE id = ?', b.room_id);
  const teacher = get<any>("SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE u.id = ? AND r.code = 'teacher'", b.teacher_id);
  if (!subject || !group || !room || !teacher) throw badRequest('Matière, groupe, salle ou enseignant inconnu');
  if (subject.program_id !== group.program_id || subject.level_id !== group.level_id) throw badRequest('La matière ne relève pas de la filière et du niveau du groupe');
  const size = get<any>('SELECT COUNT(*) AS n FROM users WHERE group_id = ?', b.group_id).n;
  return { ...b, starts_at: start, ends_at: end, capacityWarning: size > room.capacity ? `Effectif (${size}) supérieur à la capacité de la salle (${room.capacity})` : null };
}


// ── Import CSV de l'emploi du temps (vérification à blanc, puis écriture tout-ou-rien) ──
const COLS: Record<string, string[]> = {
  date: ['date', 'jour'], debut: ['debut', 'heure debut', 'de', 'start'], fin: ['fin', 'heure fin', 'a', 'end'], type: ['type', 'nature'],
  matiere: ['matiere', 'cours', 'subject', 'code matiere'], enseignant: ['enseignant', 'prof', 'professeur', 'email enseignant', 'teacher'],
  salle: ['salle', 'room'], groupe: ['groupe', 'group'], filiere: ['filiere', 'programme'], niveau: ['niveau'], note: ['note', 'remarque'],
};
const REQUIRED = ['date', 'debut', 'fin', 'type', 'matiere', 'enseignant', 'salle', 'groupe'];

function parseDate(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) ?? (() => { const d = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v); return d ? [d[0], d[3], d[2].padStart(2, '0'), d[1].padStart(2, '0')] : null; })();
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}
function parseTime(v: string): string | null {
  const m = /^(\d{1,2})\s*[:hH]\s*(\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2] ?? '0');
  return h > 23 || mi > 59 ? null : `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

type Replace = { group_id: number; from: string; to: string };

function analyseImport(csv: string, dep: number | null = null, replace?: Replace) {
  const table = parseCsv(csv);
  if (table.length < 2) throw badRequest('Le fichier doit contenir une ligne d’en-tête et au moins un créneau');
  if (table.length - 1 > 1000) throw badRequest('Un import est limité à 1 000 créneaux : découpez le fichier');
  const header = table[0].map(norm);
  const idx: Record<string, number> = {};
  for (const [key, names] of Object.entries(COLS)) { const i = header.findIndex((h) => names.includes(h)); if (i >= 0) idx[key] = i; }
  const missing = REQUIRED.filter((k) => idx[k] === undefined);
  if (missing.length) throw badRequest(`Colonnes manquantes : ${missing.join(', ')}. Colonnes attendues : date, debut, fin, type, matiere, enseignant, salle, groupe (+ filiere, niveau, note facultatives).`);

  const year = get<any>('SELECT id FROM academic_years WHERE is_current = 1');
  const groups = all<any>('SELECT g.id, g.name, g.program_id, g.level_id, p.department_id, p.code AS pcode, p.name AS pname, l.code AS lcode, l.name AS lname FROM class_groups g JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id WHERE g.academic_year_id = ?', year?.id ?? -1);
  const subjects = all<any>('SELECT id, code, name, program_id, level_id FROM subjects');
  const rooms = all<any>('SELECT id, code, name, capacity FROM rooms');
  const teachers = all<any>("SELECT u.id, u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.code = 'teacher' AND u.status = 'active'");
  const sizeOf = (gid: number) => get<any>('SELECT COUNT(*) AS n FROM users WHERE group_id = ?', gid).n as number;

  const errors: { line: number; messages: string[] }[] = [];
  const warnings: { line: number; message: string }[] = [];
  const creatable: any[] = [];
  let skippedExisting = 0;
  // créneaux déjà publiés pour ce groupe sur la période : ils seront annulés, sauf ceux que le fichier reprend à l'identique
  const replaceable = replace
    ? all<any>("SELECT id FROM timetable_entries WHERE group_id = ? AND status != 'cancelled' AND starts_at >= ? AND starts_at < ?", replace.group_id, `${replace.from}T00:00:00.000Z`, `${replace.to}T00:00:00.000Z`).map((r) => r.id as number)
    : [];
  const kept = new Set<number>();

  table.slice(1).forEach((r, i) => {
    const line = i + 2; // numéro de ligne dans le fichier (en-tête = ligne 1)
    const cell = (k: string) => (idx[k] === undefined ? '' : (r[idx[k]] ?? '').trim());
    const msgs: string[] = [];
    const date = parseDate(cell('date')); if (!date) msgs.push(`date invalide « ${cell('date')} » (attendu AAAA-MM-JJ ou JJ/MM/AAAA)`);
    const t1 = parseTime(cell('debut')); if (!t1) msgs.push(`heure de début invalide « ${cell('debut')} » (attendu HH:MM)`);
    const t2 = parseTime(cell('fin')); if (!t2) msgs.push(`heure de fin invalide « ${cell('fin')} »`);
    const kind = cell('type').toUpperCase().replace('EXAM', 'EXAMEN').replace('EXAMENEN', 'EXAMEN');
    if (!['CM', 'TD', 'TP', 'EXAMEN'].includes(kind)) msgs.push(`type invalide « ${cell('type')} » (CM, TD, TP ou EXAMEN)`);
    // groupe (avec filière et niveau pour lever une ambiguïté)
    let group: any = null;
    const gname = norm(cell('groupe'));
    if (!gname) msgs.push('groupe manquant');
    else {
      let cands = groups.filter((g) => norm(g.name) === gname);
      if (cell('filiere')) cands = cands.filter((g) => [norm(g.pcode), norm(g.pname)].includes(norm(cell('filiere'))));
      if (cell('niveau')) cands = cands.filter((g) => [norm(g.lcode), norm(g.lname)].includes(norm(cell('niveau'))));
      if (cands.length === 1) {
        group = cands[0];
        if (dep !== null && group.department_id !== dep) { msgs.push(`le groupe « ${cell('groupe')} » ne relève pas de votre département`); group = null; }
      }
      else msgs.push(cands.length ? `groupe « ${cell('groupe')} » ambigu (${cands.map((g) => `${g.pcode} ${g.lcode}`).join(', ')}) : ajoutez les colonnes filiere et niveau` : `groupe inconnu « ${cell('groupe')} » (année en cours)`);
    }
    const sn = norm(cell('matiere'));
    const subjCands = subjects.filter((s2) => norm(s2.code) === sn || norm(s2.name) === sn);
    let subject: any = null;
    if (!sn) msgs.push('matière manquante');
    else if (!subjCands.length) msgs.push(`matière inconnue « ${cell('matiere')} » (code ou nom exact)`);
    else if (group) {
      subject = subjCands.find((s2) => s2.program_id === group.program_id && s2.level_id === group.level_id) ?? null;
      if (!subject) msgs.push(`la matière « ${cell('matiere')} » ne relève pas de la filière et du niveau du groupe « ${group.name} »`);
    }
    const teacher = teachers.find((t) => t.email.toLowerCase() === cell('enseignant').toLowerCase());
    if (!teacher) msgs.push(`enseignant inconnu « ${cell('enseignant')} » (adresse e-mail d’un enseignant actif)`);
    const room = rooms.find((x) => norm(x.code) === norm(cell('salle')) || norm(x.name) === norm(cell('salle')));
    if (!room) msgs.push(`salle inconnue « ${cell('salle')} » (code ou nom exact)`);
    let starts = '', ends = '';
    if (date && t1 && t2) {
      starts = `${date}T${t1}:00.000Z`; ends = `${date}T${t2}:00.000Z`; // heure d'Abidjan = UTC
      if (ends <= starts) msgs.push('la fin doit être postérieure au début');
      else if (Date.parse(ends) - Date.parse(starts) > 8 * 3600_000) msgs.push('un créneau ne peut pas dépasser 8 heures');
    }
    if (msgs.length || !group || !subject || !teacher || !room) { errors.push({ line, messages: msgs }); return; }
    const e = { subject_id: subject.id, teacher_id: teacher.id, room_id: room.id, group_id: group.id, kind, starts_at: starts, ends_at: ends, note: cell('note') || null };
    const same = get<any>('SELECT id FROM timetable_entries WHERE subject_id = ? AND group_id = ? AND room_id = ? AND teacher_id = ? AND starts_at = ? AND ends_at = ? AND status != ?', e.subject_id, e.group_id, e.room_id, e.teacher_id, starts, ends, 'cancelled');
    if (same) { skippedExisting++; kept.add(same.id); return; }
    const db = findConflicts(e, replaceable.filter((id) => !kept.has(id))).map((c) => `conflit (${c.conflict_on}) avec « ${c.kind} ${c.subject_name} » du groupe ${c.group_name}`);
    const inFile = creatable.filter((o) => o.starts_at < ends && o.ends_at > starts && (o.room_id === e.room_id || o.teacher_id === e.teacher_id || o.group_id === e.group_id));
    for (const o of inFile) db.push(`conflit avec la ligne ${o.line} du même fichier (${o.room_id === e.room_id ? 'salle' : o.teacher_id === e.teacher_id ? 'enseignant' : 'groupe'})`);
    if (db.length) { errors.push({ line, messages: db }); return; }
    if (sizeOf(group.id) > room.capacity) warnings.push({ line, message: `effectif du groupe (${sizeOf(group.id)}) supérieur à la capacité de la salle (${room.capacity})` });
    creatable.push({ ...e, line, label: `${kind} ${subject.name}`, groupName: group.name, roomCode: room.code });
  });
  if (replace && creatable.some((c) => c.group_id !== replace.group_id)) errors.push({ line: 1, messages: ['le remplacement ne concerne qu’un seul groupe : le fichier contient d’autres groupes'] });
  return { total: table.length - 1, creatable, skippedExisting, errors, warnings, toCancel: replaceable.filter((id) => !kept.has(id)) };
}

router.post('/import', requirePerm('planning.manage'), (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const b = parse(z.object({ csv: z.string().min(10).max(300_000), dry_run: z.boolean().default(true), replace: z.object({ group_id: z.coerce.number().int().positive(), from: day, to: day }).optional() }), req.body);
  if (b.replace) assertGroupManaged(req.user!, b.replace.group_id);
  const a = analyseImport(b.csv, managedDepartment(req.user!), b.replace);
  const summary = {
    total: a.total, creatable: a.creatable.length, skippedExisting: a.skippedExisting, errors: a.errors, warnings: a.warnings, toCancel: a.toCancel.length,
    preview: a.creatable.slice(0, 25).map((c) => ({ line: c.line, label: c.label, group: c.groupName, room: c.roomCode, starts_at: c.starts_at, ends_at: c.ends_at })),
  };
  if (b.dry_run) return res.json({ ...summary, written: 0, dry_run: true });
  if (a.errors.length) return res.status(422).json({ error: { code: 'import_invalid', message: `Aucun créneau n’a été importé : ${a.errors.length} ligne(s) à corriger.` }, ...summary, written: 0, dry_run: false });
  const ids = tx(() => {
    for (const id of a.toCancel) {
      run("UPDATE timetable_entries SET status = 'cancelled', note = ?, updated_at = ? WHERE id = ?", 'Remplacé par un nouvel emploi du temps', now(), id);
      run('INSERT INTO timetable_changes(entry_id, actor_id, change) VALUES (?,?,?)', id, req.user!.id, JSON.stringify({ status: { from: 'scheduled', to: 'cancelled' }, reason: 'Remplacé par un nouvel emploi du temps' }));
    }
    return a.creatable.map((c) => run(
      'INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, kind, starts_at, ends_at, note, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
      c.subject_id, c.teacher_id, c.room_id, c.group_id, c.kind, c.starts_at, c.ends_at, c.note, req.user!.id,
    ).id);
  });
  audit(req, 'planning.imported', 'timetable_entry', null, { rows: ids.length, ignoredExisting: a.skippedExisting, cancelled: a.toCancel.length }, 'warning');
  // une seule notification par groupe (pas une par créneau)
  const byGroup = new Map<number, { n: number; entryId: number; teacherId: number }>();
  a.creatable.forEach((c, i) => { const g = byGroup.get(c.group_id) ?? { n: 0, entryId: ids[i], teacherId: c.teacher_id }; g.n++; byGroup.set(c.group_id, g); });
  for (const [groupId, g] of byGroup) publish('planning.entry_changed', { entryId: g.entryId, groupId, teacherId: g.teacherId, kind: 'created', summary: a.toCancel.length ? `Emploi du temps de la semaine mis à jour : ${g.n} créneau${g.n > 1 ? 'x' : ''} ajouté${g.n > 1 ? 's' : ''}, ${a.toCancel.length} remplacé${a.toCancel.length > 1 ? 's' : ''}` : `${g.n} créneau${g.n > 1 ? 'x' : ''} ajouté${g.n > 1 ? 's' : ''} à votre emploi du temps` });
  res.status(201).json({ ...summary, written: ids.length, dry_run: false });
});

// Matières manquantes d'un groupe, créées à partir du fichier déposé (code déduit de l'intitulé ; une matière du même nom n'est jamais dupliquée)
router.post('/subjects', requirePerm('planning.manage'), (req, res) => {
  const b = parse(z.object({ group_id: z.coerce.number().int().positive(), names: z.array(text(2, 120)).min(1).max(40) }), req.body);
  assertGroupManaged(req.user!, b.group_id);
  const g = get<any>('SELECT g.program_id, g.level_id, p.code AS pcode, l.code AS lcode FROM class_groups g JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id WHERE g.id = ?', b.group_id);
  if (!g) throw notFound('Groupe');
  const out = tx(() => b.names.map((name) => {
    const found = all<any>('SELECT id, code, name FROM subjects WHERE program_id = ? AND level_id = ?', g.program_id, g.level_id).find((s) => norm(s.name) === norm(name));
    if (found) return { ...found, created: false };
    const base = (name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z0-9]+/).filter((w) => w.length > 2).map((w) => w[0]).join('').toUpperCase() || 'MAT').slice(0, 6);
    let code = `${base}-${g.pcode}${g.lcode}`, n = 1;
    while (get('SELECT 1 FROM subjects WHERE code = ?', code)) code = `${base}${++n}-${g.pcode}${g.lcode}`;
    const id = run('INSERT INTO subjects(code, name, program_id, level_id, semester) VALUES (?,?,?,?,?)', code, name, g.program_id, g.level_id, 'Semestre 1').id;
    return { id, code, name, created: true };
  }));
  audit(req, 'planning.subjects_created', 'subject', null, { names: out.filter((s) => s.created).map((s) => s.name) });
  res.status(201).json({ subjects: out });
});

router.post('/check', requirePerm('planning.manage'), (req, res) => {
  const b = validateEntry(parse(entrySchema, req.body));
  assertGroupManaged(req.user!, b.group_id);
  res.json({ conflicts: findConflicts(b, Number(req.query.exclude) || undefined), capacityWarning: b.capacityWarning });
});

router.post('/', requirePerm('planning.manage'), (req, res) => {
  const b = validateEntry(parse(entrySchema, req.body));
  assertGroupManaged(req.user!, b.group_id);
  const conflicts = findConflicts(b);
  if (conflicts.length) throw conflict('Ce créneau entre en conflit avec le planning existant', { conflicts });
  const id = run(
    'INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, kind, starts_at, ends_at, note, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
    b.subject_id, b.teacher_id, b.room_id, b.group_id, b.kind, b.starts_at, b.ends_at, b.note ?? null, req.user!.id,
  ).id;
  audit(req, 'planning.created', 'timetable_entry', id);
  const e = get<any>(`SELECT ${SELECT} FROM timetable_entries t ${JOINS} WHERE t.id = ?`, id);
  publish('planning.entry_changed', { entryId: id, groupId: b.group_id, teacherId: b.teacher_id, kind: 'created', summary: `${e.kind} ${e.subject_name} — ${fmt(e.starts_at)} en ${e.room_code}` });
  res.status(201).json({ ...e, capacityWarning: b.capacityWarning });
});

function fmt(iso: string) {
  return new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Abidjan' });
}

router.patch('/:id', requirePerm('planning.manage'), (req, res) => {
  const cur = get<any>('SELECT * FROM timetable_entries WHERE id = ?', Number(req.params.id));
  if (!cur) throw notFound('Créneau');
  assertGroupManaged(req.user!, cur.group_id);
  const b = validateEntry(parse(entrySchema, { ...cur, ...req.body }));
  assertGroupManaged(req.user!, b.group_id);
  const conflicts = findConflicts(b, cur.id);
  if (conflicts.length) throw conflict('La modification crée un conflit', { conflicts });
  const changed = (['subject_id', 'teacher_id', 'room_id', 'group_id', 'kind', 'starts_at', 'ends_at', 'note'] as const)
    .filter((k) => String(cur[k] ?? '') !== String(b[k] ?? ''))
    .reduce((o, k) => ({ ...o, [k]: { from: cur[k], to: b[k] } }), {} as Record<string, unknown>);
  if (!Object.keys(changed).length) return res.json(cur);
  tx(() => {
    run(`UPDATE timetable_entries SET subject_id=?, teacher_id=?, room_id=?, group_id=?, kind=?, starts_at=?, ends_at=?, note=?, status='modified', updated_at=? WHERE id = ?`,
      b.subject_id, b.teacher_id, b.room_id, b.group_id, b.kind, b.starts_at, b.ends_at, b.note ?? null, now(), cur.id);
    run('INSERT INTO timetable_changes(entry_id, actor_id, change) VALUES (?,?,?)', cur.id, req.user!.id, JSON.stringify(changed));
  });
  audit(req, 'planning.modified', 'timetable_entry', cur.id, changed);
  const e = get<any>(`SELECT ${SELECT} FROM timetable_entries t ${JOINS} WHERE t.id = ?`, cur.id);
  publish('planning.entry_changed', { entryId: cur.id, groupId: b.group_id, teacherId: b.teacher_id, kind: 'modified', summary: `${e.kind} ${e.subject_name} déplacé : ${fmt(e.starts_at)} en ${e.room_code}` });
  if (cur.group_id !== b.group_id) publish('planning.entry_changed', { entryId: cur.id, groupId: cur.group_id, teacherId: cur.teacher_id, kind: 'cancelled', summary: `${e.subject_name} du ${fmt(cur.starts_at)} retiré de votre planning` });
  res.json(e);
});

router.post('/:id/cancel', requirePerm('planning.manage'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(3, 300) }), req.body);
  const cur = get<any>(`SELECT ${SELECT} FROM timetable_entries t ${JOINS} WHERE t.id = ?`, Number(req.params.id));
  if (!cur) throw notFound('Créneau');
  assertGroupManaged(req.user!, cur.group_id);
  if (cur.status === 'cancelled') return res.json({ ok: true });
  tx(() => {
    run("UPDATE timetable_entries SET status = 'cancelled', note = ?, updated_at = ? WHERE id = ?", reason, now(), cur.id);
    run('INSERT INTO timetable_changes(entry_id, actor_id, change) VALUES (?,?,?)', cur.id, req.user!.id, JSON.stringify({ status: { from: cur.status, to: 'cancelled' }, reason }));
  });
  audit(req, 'planning.cancelled', 'timetable_entry', cur.id, { reason });
  publish('planning.entry_changed', { entryId: cur.id, groupId: cur.group_id, teacherId: cur.teacher_id, kind: 'cancelled', summary: `${cur.kind} ${cur.subject_name} du ${fmt(cur.starts_at)} annulé — ${reason}` });
  res.json({ ok: true });
});

router.get('/:id/history', requirePerm('planning.read'), (req, res) => {
  res.json(all(
    `SELECT c.change, c.at, u.first_name || ' ' || u.last_name AS actor FROM timetable_changes c JOIN users u ON u.id = c.actor_id WHERE c.entry_id = ? ORDER BY c.at DESC`,
    Number(req.params.id),
  ).map((r: any) => ({ ...r, change: JSON.parse(r.change) })));
});

// Export iCalendar (synchronisation avec Google Agenda, Outlook, Calendrier iOS…)
router.get('/export.ics', requirePerm('planning.read'), (req, res) => {
  const sc = scope(req.user!, {});
  const rows = all<any>(`SELECT ${SELECT} FROM timetable_entries t ${JOINS} WHERE ${sc.sql} AND t.status != 'cancelled' AND t.ends_at > ? ORDER BY t.starts_at`, ...sc.params, new Date(Date.now() - 7 * 86400_000).toISOString());
  const d = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const esc = (s: string) => String(s ?? '').replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UniConnect//UniPlanning//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:UniConnect — Emploi du temps'];
  for (const e of rows) {
    lines.push('BEGIN:VEVENT', `UID:uc-tt-${e.id}@uniconnect`, `DTSTAMP:${d(now())}`, `DTSTART:${d(e.starts_at)}`, `DTEND:${d(e.ends_at)}`,
      `SUMMARY:${esc(`${e.kind} · ${e.subject_name}`)}`, `LOCATION:${esc(`${e.room_code} — ${e.room_name}`)}`, `DESCRIPTION:${esc(`${e.teacher_name} · ${e.program_code} ${e.level_code} ${e.group_name}`)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="uniconnect-planning.ics"');
  res.send(lines.join('\r\n'));
});
