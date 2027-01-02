import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { config } from '../config.ts';
import { requirePerm, requireRecentReauth, can, roleRank, loadPermissions } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, conflict, text, optText, optId, like, pageParams } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { publish } from '../lib/bus.ts';
import { hashPassword, passwordIssues } from '../lib/security.ts';
import { notify, queueMail } from '../lib/notify.ts';
import { flushMailAll, mailEnabled, mailProvider } from '../lib/mailer.ts';
import { diskStatus } from '../lib/diskwatch.ts';
import { parseCsv, norm } from '../lib/csv.ts';

export const router = Router();

// ── Utilisateurs ──
router.get('/users', requirePerm('users.read'), (req, res) => {
  const { limit, offset, page } = pageParams(req.query, 50);
  const q = String(req.query.q ?? '');
  const role = String(req.query.role ?? '');
  const status = String(req.query.status ?? '');
  const where = `(? = '' OR u.first_name LIKE ? ESCAPE '\\' OR u.last_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.matricule LIKE ? ESCAPE '\\')
    AND (? = '' OR EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = ?))
    AND (? = '' OR u.status = ?)`;
  const params = [q, like(q), like(q), like(q), like(q), role, role, status, status];
  const rows = all(
    `SELECT u.id, u.first_name, u.last_name, u.email, u.matricule, u.status, u.created_at, u.last_seen_at, u.mfa_enabled,
       (SELECT group_concat(r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS roles,
       p.code AS program, l.code AS level
     FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     WHERE ${where} ORDER BY u.last_name, u.first_name LIMIT ? OFFSET ?`, ...params, limit, offset,
  );
  const total = get<any>(`SELECT COUNT(*) AS n FROM users u WHERE ${where}`, ...params).n;
  res.json({ users: rows.map((u: any) => ({ ...u, roles: u.roles?.split(',') ?? [] })), total, page });
});

router.get('/users/:id', requirePerm('users.read'), (req, res) => {
  const u = get<any>('SELECT id, first_name, last_name, email, matricule, status, bio, phone, created_at, last_seen_at, mfa_enabled, program_id, level_id, group_id, department_id FROM users WHERE id = ?', Number(req.params.id));
  if (!u) throw notFound('Utilisateur');
  const { roles, perms } = loadPermissions(u.id);
  res.json({ ...u, roles, permissions: [...perms].sort(), logins: all('SELECT success, reason, ip, created_at FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 10', u.id) });
});

function assertCanManage(actor, targetRoles: string[]) {
  // On ne gère que des comptes de rang strictement inférieur au sien
  if (roleRank(targetRoles) >= roleRank(actor.roles) && !actor.roles.includes('superadmin')) throw forbidden('Tu ne peux pas gérer un compte de rang égal ou supérieur');
  if (targetRoles.some((r) => ['admin', 'officer', 'secretary', 'communication', 'superadmin'].includes(r)) && !can(actor, 'users.manage_admins')) throw forbidden('La gestion des comptes administratifs est réservée');
}

const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(160),
  first_name: text(1, 80), last_name: text(1, 80),
  roles: z.array(z.enum(['student', 'teacher', 'secretary', 'communication', 'officer', 'admin'])).min(1),
  matricule: optText(20), program_id: optId, level_id: optId, group_id: optId, department_id: optId,
  password: z.string().min(10).max(200),
});

// Création de comptes par l'administration (enseignants, responsables, admins) — jamais superadmin
router.post('/users', requirePerm('users.manage'), requireRecentReauth, (req, res) => {
  const b = parse(createUserSchema, req.body);
  assertCanManage(req.user!, b.roles);
  if (b.roles.includes('admin') && !can(req.user!, 'users.manage_admins')) throw forbidden('Création d’administrateur non autorisée');
  if (b.roles.includes('secretary') && (!b.department_id || !get('SELECT 1 FROM departments WHERE id = ?', b.department_id))) throw badRequest('Un secrétariat doit être rattaché à un département', { department_id: 'obligatoire' });
  const issues = passwordIssues(b.password);
  if (issues.length) throw badRequest(`Mot de passe temporaire trop faible : ${issues.join(', ')}`);
  if (get('SELECT 1 FROM users WHERE email = ?', b.email)) throw conflict('Cette adresse est déjà utilisée', { email: 'déjà utilisée' });
  const year = get<any>('SELECT id FROM academic_years WHERE is_current = 1');
  const id = tx(() => {
    const r = run(
      `INSERT INTO users(email, password_hash, first_name, last_name, matricule, program_id, level_id, group_id, department_id, academic_year_id, password_changed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      b.email, hashPassword(b.password), b.first_name, b.last_name, b.matricule?.toUpperCase() ?? null, b.program_id, b.level_id, b.group_id, b.department_id, year?.id ?? null, now(),
    );
    for (const code of new Set(b.roles)) run('INSERT INTO user_roles(user_id, role_id, granted_by) SELECT ?, id, ? FROM roles WHERE code = ?', r.id, req.user!.id, code);
    return r.id;
  });
  audit(req, 'admin.user_created', 'user', id, { roles: b.roles }, 'warning');
  res.status(201).json({ id, note: 'Communique le mot de passe temporaire par un canal sûr ; l’utilisateur devra le changer.' });
});

// ── Import CSV des inscriptions : rattache les étudiants existants à leur filière, niveau et groupe (par matricule ou e-mail) ──
const ROSTER_COLS: Record<string, string[]> = {
  matricule: ['matricule'], email: ['email', 'e mail', 'adresse e mail'], filiere: ['filiere', 'programme'], niveau: ['niveau'], groupe: ['groupe', 'group'],
};
function analyseRoster(csv: string) {
  const table = parseCsv(csv);
  if (table.length < 2) throw badRequest('Le fichier doit contenir une ligne d’en-tête et au moins un étudiant');
  if (table.length - 1 > 5000) throw badRequest('Un import est limité à 5 000 lignes : découpe le fichier');
  const header = table[0].map(norm);
  const idx: Record<string, number> = {};
  for (const [k, names] of Object.entries(ROSTER_COLS)) { const i = header.findIndex((h) => names.includes(h)); if (i >= 0) idx[k] = i; }
  if (idx.matricule === undefined && idx.email === undefined) throw badRequest('Colonne « matricule » (ou « email ») manquante');
  if (idx.filiere === undefined || idx.niveau === undefined) throw badRequest('Colonnes « filiere » et « niveau » obligatoires (« groupe » facultative)');
  const year = get<any>('SELECT id FROM academic_years WHERE is_current = 1');
  const programs = all<any>('SELECT id, code, name, department_id FROM programs');
  const levels = all<any>('SELECT id, code, name FROM levels');
  const groups = all<any>('SELECT id, name, program_id, level_id FROM class_groups WHERE academic_year_id = ?', year?.id ?? -1);
  const errors: { line: number; messages: string[] }[] = [];
  const changes: any[] = []; let unchanged = 0;
  const seen = new Set<number>();
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const cell = (k: string) => (idx[k] === undefined ? '' : (r[idx[k]] ?? '').trim());
    const msgs: string[] = [];
    const mat = cell('matricule').toUpperCase(); const mail = cell('email').toLowerCase();
    const u = mat ? get<any>('SELECT id, matricule, email, program_id, level_id, group_id FROM users WHERE matricule = ?', mat) : mail ? get<any>('SELECT id, matricule, email, program_id, level_id, group_id FROM users WHERE email = ?', mail) : null;
    if (!mat && !mail) msgs.push('matricule (ou e-mail) manquant');
    else if (!u) msgs.push(`aucun compte pour « ${mat || mail} » (l’étudiant doit d’abord s’inscrire)`);
    else {
      const roles = loadPermissions(u.id).roles;
      if (!(roles.length === 1 && roles[0] === 'student')) msgs.push(`« ${mat || mail} » n’est pas un compte étudiant`);
      if (seen.has(u.id)) msgs.push('étudiant déjà présent plus haut dans le fichier'); seen.add(u.id);
    }
    const prog = programs.find((p) => [norm(p.code), norm(p.name)].includes(norm(cell('filiere'))));
    if (!prog) msgs.push(`filière inconnue « ${cell('filiere')} » (code ou nom exact)`);
    const lvl = levels.find((l) => [norm(l.code), norm(l.name)].includes(norm(cell('niveau'))));
    if (!lvl) msgs.push(`niveau inconnu « ${cell('niveau')} »`);
    let group: any = null;
    if (cell('groupe') && prog && lvl) {
      group = groups.find((g) => norm(g.name) === norm(cell('groupe')) && g.program_id === prog.id && g.level_id === lvl.id) ?? null;
      if (!group) msgs.push(`groupe inconnu « ${cell('groupe')} » pour ${prog.code} ${lvl.code} (année en cours)`);
    }
    if (msgs.length || !u || !prog || !lvl) { errors.push({ line, messages: msgs }); return; }
    // groupe : celui du fichier, sinon on garde l'actuel seulement s'il correspond encore à la filière et au niveau
    const keep = u.group_id ? groups.find((g) => g.id === u.group_id && g.program_id === prog.id && g.level_id === lvl.id) : null;
    const groupId = group ? group.id : keep ? keep.id : null;
    if (u.program_id === prog.id && u.level_id === lvl.id && u.group_id === groupId) { unchanged++; return; }
    changes.push({ line, userId: u.id, who: u.matricule || u.email, program_id: prog.id, level_id: lvl.id, group_id: groupId, department_id: prog.department_id,
      from: u.program_id ? 'rattaché' : 'sans filière', to: `${prog.code} ${lvl.code}${group ? ' ' + group.name : keep ? ' ' + keep.name : ''}` });
  });
  return { total: table.length - 1, changes, unchanged, errors, yearId: year?.id ?? null };
}

router.post('/users/import-roster', requirePerm('users.manage'), (req, res) => {
  const b = parse(z.object({ csv: z.string().min(10).max(1_000_000), dry_run: z.boolean().default(true) }), req.body);
  const a = analyseRoster(b.csv);
  const summary = { total: a.total, updatable: a.changes.length, unchanged: a.unchanged, errors: a.errors, preview: a.changes.slice(0, 25).map((c) => ({ line: c.line, who: c.who, from: c.from, to: c.to })) };
  if (b.dry_run) return res.json({ ...summary, written: 0, dry_run: true });
  requireRecentReauth(req, res, () => undefined); // l'écriture en masse exige un mot de passe récent
  if (a.errors.length) return res.status(422).json({ error: { code: 'import_invalid', message: `Aucun étudiant n’a été modifié : ${a.errors.length} ligne(s) à corriger.` }, ...summary, written: 0, dry_run: false });
  tx(() => { for (const c of a.changes) run('UPDATE users SET program_id = ?, level_id = ?, group_id = ?, department_id = ?, academic_year_id = COALESCE(academic_year_id, ?), updated_at = ? WHERE id = ?', c.program_id, c.level_id, c.group_id, c.department_id, a.yearId, now(), c.userId); });
  audit(req, 'admin.roster_imported', 'user', null, { rows: a.changes.length, unchanged: a.unchanged }, 'warning');
  res.status(201).json({ ...summary, written: a.changes.length, dry_run: false });
});

router.post('/users/:id/status', requirePerm('users.manage'), (req, res) => {
  const b = parse(z.object({ status: z.enum(['active', 'suspended']), reason: optText(300) }), req.body);
  const target = get<any>('SELECT * FROM users WHERE id = ?', Number(req.params.id));
  if (!target) throw notFound('Utilisateur');
  if (target.id === req.user!.id) throw badRequest('Tu ne peux pas modifier ta propre statut');
  const { roles } = loadPermissions(target.id);
  assertCanManage(req.user!, roles);
  tx(() => {
    run('UPDATE users SET status = ? WHERE id = ?', b.status, target.id);
    if (b.status === 'suspended') run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', now(), target.id);
  });
  audit(req, b.status === 'suspended' ? 'admin.user_suspended' : 'admin.user_reactivated', 'user', target.id, { reason: b.reason }, 'warning');
  if (b.status === 'active') notify([target.id], { category: 'security', title: 'Ton compte a été réactivé', link: '/' });
  res.json({ ok: true });
});

router.post('/users/:id/reset-password', requirePerm('users.manage'), requireRecentReauth, (req, res) => {
  const b = parse(z.object({ password: z.string().min(10).max(200) }), req.body);
  const target = get<any>('SELECT * FROM users WHERE id = ?', Number(req.params.id));
  if (!target) throw notFound('Utilisateur');
  const { roles } = loadPermissions(target.id);
  assertCanManage(req.user!, roles);
  if (passwordIssues(b.password).length) throw badRequest('Mot de passe trop faible');
  tx(() => {
    run('UPDATE users SET password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', hashPassword(b.password), now(), target.id);
    run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', now(), target.id);
  });
  audit(req, 'admin.password_reset', 'user', target.id, null, 'warning');
  publish('security.alert', { userId: target.id, title: 'Mot de passe réinitialisé par l’administration', body: 'Connecte-toi avec le nouveau mot de passe fourni, puis change-le.' });
  res.json({ ok: true });
});

// ── Modération ──
router.get('/moderation', requirePerm('moderation.handle'), (req, res) => {
  res.json(all(
    `SELECT r.*, u.first_name || ' ' || u.last_name AS reporter_name,
       CASE WHEN r.entity = 'club_post' THEN (SELECT p.club_id FROM club_posts p WHERE p.id = r.entity_id) END AS club_id
     FROM reports r JOIN users u ON u.id = r.reporter_id
     WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 100`,
  ));
});

router.post('/moderation/:id', requirePerm('moderation.handle'), (req, res) => {
  const b = parse(z.object({ action: z.enum(['resolve', 'dismiss']), note: optText(500) }), req.body);
  const r = get<any>('SELECT * FROM reports WHERE id = ?', Number(req.params.id));
  if (!r) throw notFound('Signalement');
  run('UPDATE reports SET status = ?, resolution = ?, handled_by = ?, handled_at = ? WHERE id = ?', b.action === 'resolve' ? 'resolved' : 'dismissed', b.note ?? null, req.user!.id, now(), r.id);
  audit(req, 'admin.moderation', 'report', r.id, { action: b.action });
  res.json({ ok: true });
});

// ── Statistiques (données réelles uniquement) ──
router.get('/stats', requirePerm('stats.read', 'stats.global'), (req, res) => {
  const global = can(req.user!, 'stats.global');
  const base: any = {
    users: {
      total: get<any>('SELECT COUNT(*) AS n FROM users').n,
      active7d: get<any>('SELECT COUNT(*) AS n FROM users WHERE last_seen_at > ?', new Date(Date.now() - 7 * 86400_000).toISOString()).n,
      byRole: all("SELECT r.name, r.code, COUNT(ur.user_id) AS n FROM roles r LEFT JOIN user_roles ur ON ur.role_id = r.id GROUP BY r.id ORDER BY r.rank"),
      suspended: get<any>("SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'").n,
    },
    content: {
      courses: get<any>("SELECT COUNT(*) AS n FROM courses WHERE status = 'published'").n,
      resources: get<any>('SELECT COUNT(*) AS n FROM course_resources WHERE is_current = 1').n,
      announcements: get<any>('SELECT COUNT(*) AS n FROM announcements WHERE archived = 0').n,
      events: get<any>("SELECT COUNT(*) AS n FROM events WHERE status = 'published'").n,
      messages7d: get<any>('SELECT COUNT(*) AS n FROM messages WHERE created_at > ?', new Date(Date.now() - 7 * 86400_000).toISOString()).n,
    },
    support: {
      open: get<any>("SELECT COUNT(*) AS n FROM tickets WHERE status NOT IN ('resolved','closed')").n,
      overdue: get<any>("SELECT COUNT(*) AS n FROM tickets WHERE status NOT IN ('resolved','closed') AND due_at < ?", now()).n,
    },
    moderation: { open: get<any>("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'").n },
    activity14d: all(`SELECT date(at) AS day, COUNT(*) AS n FROM activity_log WHERE at > ? GROUP BY date(at) ORDER BY day`, new Date(Date.now() - 14 * 86400_000).toISOString()),
  };
  // L'espace disque concerne ceux qui reçoivent l'alerte (administrateurs et super-administrateurs), pas les autres rôles de statistiques
  if (global || req.user!.roles.includes('admin')) base.disk = diskStatus();
  if (global) {
    base.security = {
      failedLogins24h: get<any>('SELECT COUNT(*) AS n FROM login_history WHERE success = 0 AND created_at > ?', new Date(Date.now() - 86400_000).toISOString()).n,
      lockedAccounts: get<any>('SELECT COUNT(*) AS n FROM users WHERE locked_until > ?', now()).n,
      adminSessions: get<any>(`SELECT COUNT(DISTINCT s.id) AS n FROM sessions s JOIN user_roles ur ON ur.user_id = s.user_id JOIN roles r ON r.id = ur.role_id
        WHERE r.code IN ('admin','superadmin') AND s.revoked_at IS NULL AND s.expires_at > ?`, now()).n,
      superadmins: get<any>("SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'").n,
    };
    base.backups = { last: get<any>('SELECT file_name, created_at, status, size FROM backups ORDER BY id DESC LIMIT 1') ?? null, total: get<any>('SELECT COUNT(*) AS n FROM backups').n };
    base.modules = all(`SELECT module, COUNT(*) AS n FROM activity_log WHERE at > ? GROUP BY module ORDER BY n DESC`, new Date(Date.now() - 30 * 86400_000).toISOString());
    base.ai = { configured: config.ai.provider !== 'none', provider: config.ai.provider, conversations: get<any>('SELECT COUNT(*) AS n FROM assistant_conversations').n };
  }
  res.json(base);
});

// Boîte dev des e-mails (visible uniquement par les administrateurs quand aucun SMTP n'est configuré)
router.get('/mail-outbox', requirePerm('settings.manage'), (_req, res) => {
  res.json(all('SELECT id, to_email, subject, status, created_at, attempts, last_error FROM mail_outbox ORDER BY id DESC LIMIT 50'));
});

// ── Envoi d'un e-mail à tous les utilisateurs (ou à un groupe), sans quitter l'application ──
const AUDIENCES = { all: 'Tous les comptes actifs', students: 'Étudiants', teachers: 'Enseignants', staff: 'Personnel administratif', me: 'Moi seulement (essai)' } as const;
type Audience = keyof typeof AUDIENCES;
const STAFF_ROLES = ['secretary', 'communication', 'officer', 'admin', 'superadmin'];

function audienceEmails(audience: Audience, selfId: number): string[] {
  const active = "u.status = 'active' AND u.email LIKE '%@%'";
  const byRoles = (codes: string[]) => all<{ email: string }>(
    `SELECT DISTINCT u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
     WHERE ${active} AND r.code IN (${codes.map(() => '?').join(',')})`, ...codes).map((r) => r.email);
  let list: string[];
  if (audience === 'me') list = all<{ email: string }>(`SELECT u.email FROM users u WHERE u.id = ? AND ${active}`, selfId).map((r) => r.email);
  else if (audience === 'students') list = byRoles(['student']);
  else if (audience === 'teachers') list = byRoles(['teacher']);
  else if (audience === 'staff') list = byRoles(STAFF_ROLES);
  else list = all<{ email: string }>(`SELECT u.email FROM users u WHERE ${active}`).map((r) => r.email);
  return [...new Set(list.map((e) => e.toLowerCase()))];
}

router.get('/mail-audience', requirePerm('mail.broadcast'), (req, res) => {
  const a = String(req.query.audience ?? 'all') as Audience;
  if (!(a in AUDIENCES)) throw badRequest('Groupe inconnu');
  res.json({
    audience: a, count: audienceEmails(a, req.user!.id).length,
    audiences: Object.entries(AUDIENCES).map(([id, label]) => ({ id, label })),
    provider: mailProvider(), configured: mailEnabled(),
  });
});

const broadcastSchema = z.object({
  audience: z.enum(['all', 'students', 'teachers', 'staff', 'me']),
  subject: z.string().trim().min(3).max(150).regex(/^[^\r\n]+$/, 'L’objet doit tenir sur une seule ligne'),
  body: z.string().trim().min(5).max(10_000),
  expected: z.number().int().min(0).optional(),
});

router.post('/mail-broadcast', requirePerm('mail.broadcast'), requireRecentReauth, (req, res) => {
  const b = parse(broadcastSchema, req.body);
  const to = audienceEmails(b.audience, req.user!.id);
  if (!to.length) throw badRequest('Aucun destinataire pour ce groupe');
  // Garde-fou : l'écran a montré un nombre de destinataires ; s'il a changé depuis, on redemande confirmation
  if (b.expected !== undefined && b.expected !== to.length) throw conflict(`Le nombre de destinataires a changé (${to.length} au lieu de ${b.expected}). Vérifie puis renvoie.`);
  const sender = get<any>('SELECT first_name, last_name FROM users WHERE id = ?', req.user!.id);
  const body = `${b.body}\n\n—\nMessage de l’administration UniConnect (${sender.first_name} ${sender.last_name}).\n${config.publicUrl}`;
  const subject = b.audience === 'me' ? `[Essai] ${b.subject}` : b.subject;
  const broadcastId = tx(() => {
    const bid = run('INSERT INTO mail_broadcasts(sender_id, audience, subject, recipients) VALUES (?,?,?,?)', req.user!.id, b.audience, subject, to.length).id;
    for (const email of to) queueMail(email, subject, body, bid);
    return bid;
  });
  audit(req, 'admin.mail_broadcast', 'mail', null, { audience: b.audience, recipients: to.length, subject: b.subject }, 'warning');
  flushMailAll();
  res.status(201).json({ id: broadcastId, queued: to.length, sentNow: mailEnabled(), provider: mailProvider() });
});

// Journal des envois en masse : preuve, message par message, que le service d'envoi les a acceptés
router.get('/mail-broadcasts', requirePerm('mail.broadcast'), (_req, res) => {
  const rows = all<any>(
    `SELECT b.id, b.audience, b.subject, b.recipients, b.created_at, u.first_name || ' ' || u.last_name AS sender,
       (SELECT COUNT(*) FROM mail_outbox m WHERE m.broadcast_id = b.id AND m.status = 'sent') AS sent,
       (SELECT COUNT(*) FROM mail_outbox m WHERE m.broadcast_id = b.id AND m.status = 'queued') AS queued,
       (SELECT COUNT(*) FROM mail_outbox m WHERE m.broadcast_id = b.id AND m.status = 'failed') AS failed,
       (SELECT COUNT(*) FROM mail_outbox m WHERE m.broadcast_id = b.id AND m.status = 'dev') AS dev,
       (SELECT m.last_error FROM mail_outbox m WHERE m.broadcast_id = b.id AND m.last_error IS NOT NULL ORDER BY m.id DESC LIMIT 1) AS last_error
     FROM mail_broadcasts b LEFT JOIN users u ON u.id = b.sender_id ORDER BY b.id DESC LIMIT 30`);
  res.json({ broadcasts: rows, provider: mailProvider(), configured: mailEnabled() });
});

router.get('/mail-broadcasts/:id/messages', requirePerm('mail.broadcast'), (req, res) => {
  const id = Number(req.params.id);
  const b = get<any>('SELECT id, subject, created_at, recipients FROM mail_broadcasts WHERE id = ?', id);
  if (!b) throw notFound('Envoi');
  const status = String(req.query.status ?? '');
  const messages = all<any>(
    `SELECT id, to_email, status, sent_at, attempts, last_error, provider_id FROM mail_outbox
     WHERE broadcast_id = ? AND (? = '' OR status = ?) ORDER BY id LIMIT 500`, id, status, status);
  res.json({ broadcast: b, messages });
});

// Remet en file les messages échoués (limite journalière du service, panne passagère) pour les renvoyer
router.post('/mail-broadcasts/:id/retry', requirePerm('mail.broadcast'), requireRecentReauth, (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM mail_broadcasts WHERE id = ?', id)) throw notFound('Envoi');
  const n = run("UPDATE mail_outbox SET status = 'queued', attempts = 0, last_error = NULL WHERE broadcast_id = ? AND status = 'failed'", id).changes;
  audit(req, 'admin.mail_broadcast_retry', 'mail', id, { requeued: n }, 'warning');
  if (n) flushMailAll();
  res.json({ requeued: n });
});

