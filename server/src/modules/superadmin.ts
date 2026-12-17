import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { config } from '../config.ts';
import { requirePerm, requireRecentReauth, loadPermissions } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, conflict, text, optText, isoDate } from '../lib/http.ts';
import { audit, verifyAuditChain } from '../lib/audit.ts';
import { publish } from '../lib/bus.ts';
import { PERMISSIONS, ROLES } from '../lib/rbac.ts';
import { notify } from '../lib/notify.ts';
import { createBackup } from '../lib/backup.ts';
import { mailEnabled, mailProvider } from '../lib/mailer.ts';
import { registrationOpen } from './auth.ts';
import path from 'node:path';
import { audienceSummary, validateAccent } from './site.ts';

export const router = Router();

// ── Rôles et permissions ──
router.get('/rbac', requirePerm('roles.manage'), (_req, res) => {
  res.json({
    roles: all('SELECT * FROM roles ORDER BY rank'),
    permissions: PERMISSIONS,
    rolePermissions: all('SELECT r.code AS role, p.code AS permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id'),
    catalogRoles: ROLES,
  });
});

router.put('/roles/:code/permissions', requirePerm('roles.manage'), requireRecentReauth, (req, res) => {
  const code = String(req.params.code);
  if (code === 'superadmin') throw forbidden('Les permissions du Super Administrateur ne sont pas modifiables');
  const role = get<any>('SELECT * FROM roles WHERE code = ?', code);
  if (!role) throw notFound('Rôle');
  const { permissions } = parse(z.object({ permissions: z.array(z.string()).max(100) }), req.body);
  const valid = new Set(PERMISSIONS.map((p) => p.code));
  const chosen = [...new Set(permissions.filter((p) => valid.has(p)))];
  const before = all<any>('SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?', role.id).map((r) => r.code);
  tx(() => {
    run('DELETE FROM role_permissions WHERE role_id = ?', role.id);
    for (const code of chosen) run('INSERT INTO role_permissions(role_id, permission_id) SELECT ?, id FROM permissions WHERE code = ?', role.id, code);
  });
  audit(req, 'superadmin.role_permissions_changed', 'role', role.code, { before, after: chosen }, 'critical');
  res.json({ ok: true });
});

// Permissions individuelles (périmètre fin d'un administrateur/responsable)
router.put('/users/:id/permissions', requirePerm('roles.manage'), requireRecentReauth, (req, res) => {
  const uid = Number(req.params.id);
  const u = get<any>('SELECT * FROM users WHERE id = ?', uid);
  if (!u) throw notFound('Utilisateur');
  const { grants, denies } = parse(z.object({ grants: z.array(z.string()).max(60).default([]), denies: z.array(z.string()).max(60).default([]) }), req.body);
  const valid = new Set(PERMISSIONS.map((p) => p.code));
  tx(() => {
    run('DELETE FROM user_permissions WHERE user_id = ?', uid);
    for (const c of new Set(grants.filter((p) => valid.has(p)))) run("INSERT INTO user_permissions(user_id, permission_id, effect, granted_by) SELECT ?, id, 'grant', ? FROM permissions WHERE code = ?", uid, req.user!.id, c);
    for (const c of new Set(denies.filter((p) => valid.has(p)))) run("INSERT INTO user_permissions(user_id, permission_id, effect, granted_by) SELECT ?, id, 'deny', ? FROM permissions WHERE code = ?", uid, req.user!.id, c);
  });
  audit(req, 'superadmin.user_permissions_changed', 'user', uid, { grants, denies }, 'critical');
  res.json({ ok: true });
});

router.put('/users/:id/roles', requirePerm('users.manage_admins'), requireRecentReauth, (req, res) => {
  const uid = Number(req.params.id);
  const u = get<any>('SELECT * FROM users WHERE id = ?', uid);
  if (!u) throw notFound('Utilisateur');
  const { roles } = parse(z.object({ roles: z.array(z.enum(['student', 'teacher', 'secretary', 'communication', 'officer', 'admin', 'superadmin'])).min(1) }), req.body);
  const before = loadPermissions(uid).roles;
  const wasSuper = before.includes('superadmin');
  const willSuper = roles.includes('superadmin');
  if (willSuper && !wasSuper) {
    const count = get<any>("SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'").n;
    if (count >= config.maxSuperadmins) throw conflict(`Nombre maximal de Super Administrateurs atteint (${config.maxSuperadmins})`);
  }
  if (wasSuper && !willSuper) {
    const count = get<any>("SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'").n;
    if (count <= 1) throw conflict('Impossible de retirer le dernier Super Administrateur');
  }
  tx(() => {
    run('DELETE FROM user_roles WHERE user_id = ?', uid);
    for (const code of new Set(roles)) run('INSERT INTO user_roles(user_id, role_id, granted_by) SELECT ?, id, ? FROM roles WHERE code = ?', uid, req.user!.id, code);
  });
  audit(req, 'superadmin.roles_changed', 'user', uid, { before, after: roles }, 'critical');
  if (willSuper && !wasSuper) publish('security.alert', { userId: null, title: 'Promotion Super Administrateur', body: `${u.first_name} ${u.last_name} a été promu Super Administrateur.` });
  notify([uid], { category: 'security', title: 'Vos rôles ont été modifiés', body: `Rôles actuels : ${roles.join(', ')}`, priority: 'high', link: '/' });
  res.json({ ok: true });
});

// ── Journaux d'audit ──
router.get('/audit', requirePerm('audit.read'), (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  const severity = String(req.query.severity ?? '');
  const action = String(req.query.action ?? '');
  const rows = all(
    `SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.details, a.ip, a.severity, u.first_name || ' ' || u.last_name AS actor
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     WHERE (? = '' OR a.severity = ?) AND (? = '' OR a.action LIKE ?) ORDER BY a.id DESC LIMIT ?`,
    severity, severity, action, `${action}%`, limit,
  );
  res.json(rows.map((r: any) => ({ ...r, details: r.details ? JSON.parse(r.details) : null })));
});

router.get('/audit/verify', requirePerm('audit.read'), (req, res) => {
  const result = verifyAuditChain();
  audit(req, 'superadmin.audit_verified', 'audit', null, result);
  res.json(result);
});

router.get('/security/alerts', requirePerm('security.read'), (_req, res) => {
  res.json({
    criticalAudit: all("SELECT a.at, a.action, a.details, u.first_name || ' ' || u.last_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE a.severity = 'critical' ORDER BY a.id DESC LIMIT 20").map((r: any) => ({ ...r, details: r.details ? JSON.parse(r.details) : null })),
    lockedAccounts: all('SELECT id, first_name, last_name, email, locked_until FROM users WHERE locked_until > ?', now()),
    recentFailedLogins: all('SELECT email, reason, ip, created_at FROM login_history WHERE success = 0 ORDER BY id DESC LIMIT 20'),
    suspiciousAttendance: all(`SELECT a.title, r.flag_reason, r.checked_at FROM attendance_records r JOIN attendance_sessions a ON a.id = r.session_id WHERE r.flagged = 1 ORDER BY r.id DESC LIMIT 20`),
    chain: verifyAuditChain(),
  });
});

// ── Paramètres généraux ──
const PUBLIC_SETTINGS = ['institution.name', 'institution.short', 'institution.logo_file_id', 'map.width', 'map.height', 'map.configured', 'map.metres_per_unit', 'support.enabled'];

router.get('/settings', requirePerm('settings.manage'), (_req, res) => {
  res.json({
    settings: Object.fromEntries(all<any>('SELECT key, value FROM settings').map((r) => [r.key, r.value])),
    ai: { provider: config.ai.provider, model: config.ai.model, configured: config.ai.provider !== 'none' && !!config.ai.apiKey, dailyQuota: config.ai.dailyQuota, dailyQuotaStudent: config.ai.dailyQuotaStudent },
    smtp: { configured: mailEnabled(), provider: mailProvider() },
    registration: { open: registrationOpen(), domain: config.registrationDomain },
    limits: { maxSuperadmins: config.maxSuperadmins, maxUploadMb: config.maxUploadMb },
  });
});

router.get('/audience', requirePerm('settings.manage'), (req, res) => {
  res.json(audienceSummary(Math.min(Math.max(Number(req.query.days) || 30, 1), 365)));
});

router.put('/settings', requirePerm('settings.manage'), (req, res) => {
  const items = parse(z.record(z.string(), z.string().max(500)), req.body);
  if ('brand.accent' in items) validateAccent(items['brand.accent']);
  tx(() => {
    for (const [key, value] of Object.entries(items)) {
      if (!/^[a-z][a-z0-9_.]{1,60}$/.test(key)) continue;
      run('INSERT INTO settings(key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at', key, value, req.user!.id, now());
    }
  });
  audit(req, 'superadmin.settings_changed', 'settings', null, { keys: Object.keys(items) }, 'warning');
  res.json({ ok: true });
});

// ── Organisation universitaire et années académiques ──
router.get('/academic', requirePerm('academic.manage'), (_req, res) => {
  res.json({
    faculties: all('SELECT * FROM faculties ORDER BY name'),
    departments: all('SELECT * FROM departments ORDER BY name'),
    programs: all('SELECT * FROM programs ORDER BY name'),
    levels: all('SELECT * FROM levels ORDER BY ord'),
    groups: all('SELECT g.*, p.code AS program_code, l.code AS level_code, ay.label AS year FROM class_groups g JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id JOIN academic_years ay ON ay.id = g.academic_year_id ORDER BY ay.label DESC, p.code'),
    subjects: all('SELECT s.*, p.code AS program_code, l.code AS level_code FROM subjects s JOIN programs p ON p.id = s.program_id JOIN levels l ON l.id = s.level_id ORDER BY s.name'),
    rooms: all('SELECT * FROM rooms ORDER BY code'),
    years: all('SELECT * FROM academic_years ORDER BY starts_on DESC'),
    services: all('SELECT * FROM services ORDER BY name'),
  });
});

const ENTITY = {
  faculty: { table: 'faculties', cols: ['code', 'name'] },
  department: { table: 'departments', cols: ['code', 'name', 'faculty_id'] },
  program: { table: 'programs', cols: ['code', 'name', 'description', 'department_id'] },
  subject: { table: 'subjects', cols: ['code', 'name', 'program_id', 'level_id', 'semester', 'credits'] },
  room: { table: 'rooms', cols: ['code', 'name', 'building_id', 'capacity', 'kind'] },
  group: { table: 'class_groups', cols: ['name', 'program_id', 'level_id', 'academic_year_id'] },
  service: { table: 'services', cols: ['code', 'name', 'description', 'email', 'hours', 'building_id', 'sla_hours'] },
} as const;

router.post('/academic/:entity', requirePerm('academic.manage'), (req, res) => {
  const spec = ENTITY[req.params.entity as keyof typeof ENTITY];
  if (!spec) throw notFound('Entité');
  const body = req.body ?? {};
  const cols = spec.cols.filter((c) => body[c] !== undefined && body[c] !== '');
  if (!cols.length) throw badRequest('Aucune donnée');
  const r = run(`INSERT INTO ${spec.table}(${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => body[c]));
  audit(req, 'superadmin.academic_created', String(req.params.entity), r.id);
  res.status(201).json({ id: r.id });
});

router.post('/academic/service/:id/staff', requirePerm('academic.manage'), (req, res) => {
  const b = parse(z.object({ user_id: z.coerce.number().int().positive(), is_lead: z.boolean().default(false) }), req.body);
  run('INSERT OR REPLACE INTO service_staff(service_id, user_id, is_lead) VALUES (?,?,?)', Number(req.params.id), b.user_id, b.is_lead ? 1 : 0);
  res.json({ ok: true });
});

// Passage à une nouvelle année académique (préserve tout l'historique)
router.post('/academic/years', requirePerm('academic.manage'), requireRecentReauth, (req, res) => {
  const b = parse(z.object({ label: text(4, 20), starts_on: isoDate, ends_on: isoDate, make_current: z.boolean().default(false) }), req.body);
  if (get('SELECT 1 FROM academic_years WHERE label = ?', b.label)) throw conflict('Cette année existe déjà');
  const id = tx(() => {
    if (b.make_current) run('UPDATE academic_years SET is_current = 0');
    return run('INSERT INTO academic_years(label, starts_on, ends_on, is_current) VALUES (?,?,?,?)', b.label, b.starts_on.slice(0, 10), b.ends_on.slice(0, 10), b.make_current ? 1 : 0).id;
  });
  audit(req, 'superadmin.year_created', 'academic_year', id, { current: b.make_current }, 'warning');
  res.status(201).json({ id });
});

router.post('/academic/years/:id/activate', requirePerm('academic.manage'), requireRecentReauth, (req, res) => {
  const y = get<any>('SELECT * FROM academic_years WHERE id = ?', Number(req.params.id));
  if (!y) throw notFound('Année');
  tx(() => { run('UPDATE academic_years SET is_current = 0'); run('UPDATE academic_years SET is_current = 1 WHERE id = ?', y.id); });
  audit(req, 'superadmin.year_activated', 'academic_year', y.id, { label: y.label }, 'critical');
  res.json({ ok: true, note: 'L’historique des années précédentes est conservé.' });
});

// ── Sauvegardes ──
router.get('/backups', requirePerm('backups.manage'), (_req, res) => {
  res.json(all("SELECT b.id, b.file_name, b.size, b.sha256, b.status, b.created_at, u.first_name || ' ' || u.last_name AS created_by FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.id DESC LIMIT 30"));
});

router.post('/backups', requirePerm('backups.manage'), requireRecentReauth, (req, res) => {
  const b = createBackup(req.user!.id);
  audit(req, 'superadmin.backup_created', 'backup', path.basename(b.file), { size: b.size, sha256: b.sha256 }, 'warning');
  res.status(201).json({ file: path.basename(b.file), size: b.size, sha256: b.sha256 });
});
