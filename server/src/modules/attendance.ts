import crypto from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, text, optId, HttpError } from '../lib/http.ts';
import { randomToken, rotatingCode, sha256 } from '../lib/security.ts';
import { audit } from '../lib/audit.ts';
import { publish } from '../lib/bus.ts';
import { attendanceStreak } from '../lib/streak.ts';

export const router = Router();

const LATE_AFTER_MIN = 15;

function windowIndex(rotation: number, at = Date.now()) {
  return Math.floor(at / 1000 / rotation);
}
function ownSession(userId: number, sessionId: number, user) {
  const s = get<any>('SELECT * FROM attendance_sessions WHERE id = ?', sessionId);
  if (!s) throw notFound('Séance');
  if (s.teacher_id !== userId && !can(user, 'learn.manage')) throw forbidden();
  return s;
}
function roster(groupId: number) {
  return all<any>(
    `SELECT u.id, u.first_name, u.last_name, u.matricule FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
     WHERE r.code = 'student' AND u.status = 'active' AND u.group_id = ? ORDER BY u.last_name, u.first_name`, groupId,
  );
}
function autoClose(s: any) {
  if (s.status === 'open' && s.closes_at < now()) closeSession(s);
}
function closeSession(s: any) {
  tx(() => {
    run("UPDATE attendance_sessions SET status = 'closed', closes_at = MIN(closes_at, ?) WHERE id = ?", now(), s.id);
    for (const st of roster(s.group_id)) {
      run("INSERT OR IGNORE INTO attendance_records(session_id, student_id, status, method) VALUES (?,?, 'absent', 'manual')", s.id, st.id);
    }
  });
}

router.get('/options', requirePerm('attendance.manage'), (req, res) => {
  res.json({
    upcoming: all(
      `SELECT t.id, t.kind, t.starts_at, t.ends_at, t.subject_id, t.group_id, s.name AS subject_name, g.name AS group_name, p.code AS program_code, l.code AS level_code
       FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN class_groups g ON g.id = t.group_id JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id
       WHERE t.teacher_id = ? AND t.status != 'cancelled' AND t.ends_at > ? AND t.starts_at < ? ORDER BY t.starts_at LIMIT 10`,
      req.user!.id, new Date(Date.now() - 3 * 3600_000).toISOString(), new Date(Date.now() + 7 * 86400_000).toISOString(),
    ),
  });
});

router.post('/sessions', requirePerm('attendance.manage'), (req, res) => {
  const b = parse(z.object({
    timetable_entry_id: optId,
    subject_id: optId,
    group_id: optId,
    duration_minutes: z.coerce.number().int().min(2).max(240).default(15),
    rotation_seconds: z.coerce.number().int().min(10).max(120).default(20),
    require_pin: z.boolean().default(false),
  }), req.body);
  let subjectId = b.subject_id, groupId = b.group_id, title = '';
  if (b.timetable_entry_id) {
    const t = get<any>('SELECT t.*, s.name AS subject FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id WHERE t.id = ?', b.timetable_entry_id);
    if (!t || (t.teacher_id !== req.user!.id && !can(req.user!, 'learn.manage'))) throw forbidden('Ce créneau ne vous est pas attribué');
    subjectId = t.subject_id; groupId = t.group_id; title = `${t.kind} ${t.subject}`;
  }
  if (!subjectId || !groupId) throw badRequest('Choisissez un créneau ou une matière et un groupe');
  if (!title) title = get<any>('SELECT name FROM subjects WHERE id = ?', subjectId)?.name ?? 'Séance';
  const opens = now();
  const closes = new Date(Date.now() + b.duration_minutes * 60_000).toISOString();
  const pin = b.require_pin ? String(crypto.randomInt(1000, 10000)) : null;
  const r = run(
    'INSERT INTO attendance_sessions(timetable_entry_id, subject_id, group_id, teacher_id, title, secret, rotation_seconds, require_pin, pin, opens_at, closes_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    b.timetable_entry_id, subjectId, groupId, req.user!.id, title, randomToken(32), b.rotation_seconds, b.require_pin ? 1 : 0, pin, opens, closes,
  );
  audit(req, 'attendance.session_opened', 'attendance_session', r.id);
  res.status(201).json({ id: r.id });
});

router.get('/sessions', requirePerm('attendance.manage'), (req, res) => {
  for (const s of all<any>("SELECT * FROM attendance_sessions WHERE teacher_id = ? AND status = 'open'", req.user!.id)) autoClose(s);
  res.json(all(
    `SELECT a.id, a.title, a.status, a.opens_at, a.closes_at, g.name AS group_name, p.code AS program_code, l.code AS level_code,
       (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id = a.id AND r.status IN ('present','late')) AS present_count,
       (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id = a.id AND r.flagged = 1) AS flagged_count,
       (SELECT COUNT(*) FROM users u WHERE u.group_id = a.group_id AND u.status = 'active') AS expected_count
     FROM attendance_sessions a JOIN class_groups g ON g.id = a.group_id JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id
     WHERE a.teacher_id = ? ORDER BY a.opens_at DESC LIMIT 50`, req.user!.id,
  ));
});

router.get('/sessions/:id', requirePerm('attendance.manage'), (req, res) => {
  const s = ownSession(req.user!.id, Number(req.params.id), req.user);
  autoClose(s);
  const fresh = get<any>('SELECT * FROM attendance_sessions WHERE id = ?', s.id);
  const records = new Map(all<any>('SELECT * FROM attendance_records WHERE session_id = ?', s.id).map((r) => [r.student_id, r]));
  res.json({
    ...fresh, secret: undefined,
    roster: roster(s.group_id).map((st) => ({ ...st, record: records.get(st.id) ?? null })),
  });
});

/** Code courant + QR (renouvelé toutes les rotation_seconds). Le QR ne contient que l'identifiant de séance et le code. */
router.get('/sessions/:id/code', requirePerm('attendance.manage'), async (req, res) => {
  const s = ownSession(req.user!.id, Number(req.params.id), req.user);
  autoClose(s);
  if (get<any>('SELECT status FROM attendance_sessions WHERE id = ?', s.id).status !== 'open') return res.json({ closed: true });
  const w = windowIndex(s.rotation_seconds);
  const code = rotatingCode(s.secret, w);
  const expiresIn = s.rotation_seconds - (Math.floor(Date.now() / 1000) % s.rotation_seconds);
  const qrSvg = await QRCode.toString(`UCPRES:${s.id}:${code}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0B1A2B', light: '#00000000' } });
  res.json({ code, qrSvg, expiresIn, pin: s.pin, closesAt: s.closes_at });
});

router.post('/check-in', requirePerm('attendance.check_in'), (req, res) => {
  const u = req.user!;
  const b = parse(z.object({
    session_id: z.coerce.number().int().positive(),
    code: z.string().trim().toUpperCase().length(6),
    pin: z.string().trim().max(8).optional(),
    device_id: z.string().min(8).max(80),
  }), req.body);
  const s = get<any>('SELECT * FROM attendance_sessions WHERE id = ?', b.session_id);
  if (!s) throw notFound('Séance');
  autoClose(s);
  if (get<any>('SELECT status FROM attendance_sessions WHERE id = ?', s.id).status !== 'open') throw new HttpError(410, 'La séance est close', 'closed');
  if (u.group_id !== s.group_id) {
    audit(req, 'attendance.wrong_group', 'attendance_session', s.id, null, 'warning');
    throw forbidden('Cette séance ne concerne pas votre groupe');
  }
  const w = windowIndex(s.rotation_seconds);
  // Fenêtre courante ou précédente (tolérance de latence réseau)
  const valid = [w, w - 1].some((i) => rotatingCode(s.secret, i) === b.code);
  if (!valid) throw new HttpError(422, 'Code expiré ou invalide : scannez le QR code affiché actuellement', 'invalid_code');
  if (s.require_pin && b.pin !== s.pin) throw new HttpError(422, 'Code oral incorrect', 'invalid_pin');
  const existing = get<any>('SELECT * FROM attendance_records WHERE session_id = ? AND student_id = ?', s.id, u.id);
  if (existing) return res.json({ ok: true, status: existing.status, already: true });
  const deviceHash = sha256(`${s.id}:${b.device_id}`);
  const sameDevice = get<any>('SELECT student_id FROM attendance_records WHERE session_id = ? AND device_hash = ? AND student_id != ?', s.id, deviceHash, u.id);
  const late = Date.now() - Date.parse(s.opens_at) > LATE_AFTER_MIN * 60_000;
  const status = late ? 'late' : 'present';
  run(
    "INSERT INTO attendance_records(session_id, student_id, status, method, ip, device_hash, flagged, flag_reason) VALUES (?,?,?,'qr',?,?,?,?)",
    s.id, u.id, status, req.ip, deviceHash, sameDevice ? 1 : 0, sameDevice ? 'Appareil déjà utilisé par un autre étudiant pour cette séance' : null,
  );
  if (sameDevice) audit(req, 'attendance.suspicious_device', 'attendance_session', s.id, { students: [sameDevice.student_id, u.id] }, 'warning');
  publish('attendance.recorded', { sessionId: s.id, studentId: u.id, status });
  res.status(201).json({ ok: true, status, title: s.title });
});

router.post('/sessions/:id/close', requirePerm('attendance.manage'), (req, res) => {
  const s = ownSession(req.user!.id, Number(req.params.id), req.user);
  closeSession(s);
  audit(req, 'attendance.session_closed', 'attendance_session', s.id);
  res.json({ ok: true });
});

router.put('/sessions/:id/students/:studentId', requirePerm('attendance.manage'), (req, res) => {
  const s = ownSession(req.user!.id, Number(req.params.id), req.user);
  const b = parse(z.object({ status: z.enum(['present', 'absent', 'late', 'excused']), reason: text(3, 300) }), req.body);
  const studentId = Number(req.params.studentId);
  if (!roster(s.group_id).some((st) => st.id === studentId)) throw badRequest("L'étudiant n'appartient pas à ce groupe");
  const prev = get<any>('SELECT * FROM attendance_records WHERE session_id = ? AND student_id = ?', s.id, studentId);
  run(
    `INSERT INTO attendance_records(session_id, student_id, status, method, corrected_by, correction_reason) VALUES (?,?,?,'manual',?,?)
     ON CONFLICT(session_id, student_id) DO UPDATE SET status = excluded.status, corrected_by = excluded.corrected_by, correction_reason = excluded.correction_reason`,
    s.id, studentId, b.status, req.user!.id, b.reason,
  );
  audit(req, 'attendance.corrected', 'attendance_record', `${s.id}:${studentId}`, { from: prev?.status ?? null, to: b.status, reason: b.reason }, 'warning');
  res.json({ ok: true });
});

router.get('/sessions/:id/export.csv', requirePerm('attendance.manage'), (req, res) => {
  const s = ownSession(req.user!.id, Number(req.params.id), req.user);
  const rows = all<any>(
    `SELECT u.matricule, u.last_name, u.first_name, COALESCE(r.status, 'non renseigné') AS status, r.method, r.checked_at, r.flagged, r.correction_reason
     FROM users u LEFT JOIN attendance_records r ON r.student_id = u.id AND r.session_id = ? WHERE u.group_id = ? AND u.status = 'active' ORDER BY u.last_name`,
    s.id, s.group_id,
  );
  // Protection contre l'injection de formules (Excel/LibreOffice) : une cellule commençant par = + - @ ou un
  // caractère de contrôle est neutralisée par une apostrophe ; les noms sont saisis par les étudiants eux-mêmes.
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const csv = ['Matricule;Nom;Prénom;Statut;Méthode;Horodatage;Suspect;Justification', ...rows.map((r) => [r.matricule, r.last_name, r.first_name, r.status, r.method, r.checked_at, r.flagged ? 'oui' : '', r.correction_reason].map(esc).join(';'))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="presences-seance-${s.id}.csv"`);
  res.send('﻿' + csv);
});

router.get('/me', requirePerm('attendance.check_in'), (req, res) => {
  const rows = all<any>(
    `SELECT r.status, r.checked_at, r.method, a.title, a.opens_at, s.name AS subject FROM attendance_records r JOIN attendance_sessions a ON a.id = r.session_id
     JOIN subjects s ON s.id = a.subject_id WHERE r.student_id = ? ORDER BY a.opens_at DESC LIMIT 100`, req.user!.id,
  );
  const bySubject: Record<string, { total: number; present: number }> = {};
  for (const r of rows) {
    const k = r.subject;
    bySubject[k] ??= { total: 0, present: 0 };
    bySubject[k].total++;
    if (r.status === 'present' || r.status === 'late' || r.status === 'excused') bySubject[k].present++;
  }
  const open = all<any>(
    `SELECT a.id, a.title, a.closes_at, a.require_pin FROM attendance_sessions a WHERE a.group_id = ? AND a.status = 'open' AND a.closes_at > ?
       AND NOT EXISTS (SELECT 1 FROM attendance_records r WHERE r.session_id = a.id AND r.student_id = ?)`, req.user!.group_id ?? -1, now(), req.user!.id,
  );
  // Série d'assiduité (séances terminées et pointées seulement ; jamais de classement entre étudiants)
  const streakRows = all<any>(
    `SELECT substr(a.opens_at, 1, 10) AS day, r.status FROM attendance_records r JOIN attendance_sessions a ON a.id = r.session_id
     WHERE r.student_id = ? ORDER BY a.opens_at DESC LIMIT 400`, req.user!.id,
  );
  res.json({ streak: attendanceStreak(streakRows), history: rows, bySubject: Object.entries(bySubject).map(([subject, v]) => ({ subject, ...v, rate: v.total ? Math.round((v.present / v.total) * 100) : null })), open });
});
