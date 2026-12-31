import { spamGuard } from '../lib/antispam.ts';
import { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { config } from '../config.ts';
import {
  hashPassword, verifyPassword, DUMMY_HASH, passwordIssues, sha256,
  newTotpSecret, verifyTotp, otpauthUrl, sealSecret, openSecret, isSealed,
} from '../lib/security.ts';
import {
  createSession, setSessionCookie, SESSION_COOKIE, requireAuth, loadPermissions, isSensitive,
} from '../lib/auth.ts';
import { HttpError, parse, badRequest, text, optId, optText } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { dndSettingsOf, dndState } from '../lib/dnd.ts';
import { queueMail, NOTIFICATION_CATEGORIES } from '../lib/notify.ts';
import { publish } from '../lib/bus.ts';
import { issueCode, checkCode, CODE_TTL_MIN } from '../lib/codes.ts';
import { flushMailSoon, mailProvider } from '../lib/mailer.ts';

export const router = Router();

const isTest = process.env.NODE_ENV === 'test';
// Compteurs SÉPARÉS par action (un étudiant qui se connecte ne consomme plus le quota des autres). Pour les actions qui prouvent
// quelque chose (mot de passe, code), seuls les ÉCHECS comptent : sur le Wi-Fi d'un campus (une seule adresse IP publique),
// des centaines de connexions réussies ne bloquent personne, alors qu'une devinette de mot de passe reste plafonnée.
const limiter = (limit: number, onlyFailures: boolean) => rateLimit({
  windowMs: 15 * 60_000, limit: isTest ? 1000 : limit, skipSuccessfulRequests: onlyFailures,
  standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Trop de tentatives. Réessaie dans quelques minutes.' } },
});
const registerLimiter = limiter(60, false);       // création de comptes : tout appel compte, pour freiner le spam
// Connexion, deux plafonds sur les ÉCHECS seulement : par adresse + e-mail (une personne qui se trompe ne bloque que son propre essai,
// pas le campus entier) et, en plus large, par adresse seule (filet contre quelqu'un qui essaie beaucoup d'e-mails depuis un même poste).
// Le verrouillage du compte (5 échecs) s'ajoute. LOGIN_IP_LIMIT permet de régler le plafond par adresse.
const loginPairLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: isTest ? 1000 : 10, skipSuccessfulRequests: true,
  standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 160)}`,
  message: { error: { code: 'rate_limited', message: 'Trop de tentatives. Réessaie dans quelques minutes.' } },
});
const loginLimiter = limiter(Number(process.env.LOGIN_IP_LIMIT) || 200, true);
const codeLimiter = limiter(30, true);            // codes e-mail / TOTP : échecs uniquement
const mailLimiter = limiter(30, false);           // actions qui envoient un e-mail : tout appel compte
const reauthLimiter = limiter(30, true);
const passwordLimiter = limiter(20, true);
const resetLimiter = limiter(30, true);
const profileLimiter = limiter(30, false);

// Première double authentification d'un rôle sensible : en production avec un VRAI envoi d'e-mails, le mot de passe seul ne suffit pas
// à enrôler son propre appareil (sinon qui connaît le mot de passe d'un compte admin non enrôlé le prendrait). Un code à usage unique,
// envoyé à l'adresse du compte, est exigé avant de délivrer le secret TOTP.
export const enrollNeedsEmailCode = () => config.isProd && ['brevo', 'smtp'].includes(mailProvider());

export const LOGIN_FAILED = 'Identifiants incorrects, ou compte temporairement verrouillé après plusieurs échecs.';
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export function meResponse(userId: number, sessionMfaVerified: boolean) {
  const u = get<any>(
    `SELECT u.id, u.email, u.first_name, u.last_name, u.matricule, u.status, u.program_id, u.level_id, u.group_id, u.department_id,
            u.academic_year_id, u.avatar_file_id, u.bio, u.phone, u.show_online, u.mfa_enabled, u.onboarded_at, u.created_at,
            p.name AS program_name, p.code AS program_code, l.code AS level_code, l.name AS level_name, g.name AS group_name,
            d.name AS department_name, ay.label AS academic_year
     FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     LEFT JOIN class_groups g ON g.id = u.group_id LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN academic_years ay ON ay.id = u.academic_year_id WHERE u.id = ?`,
    userId,
  );
  const { roles, perms } = loadPermissions(userId);
  const mfaRequired = isSensitive(roles);
  return {
    user: u,
    roles,
    primaryRole: roles[0] ?? 'student',
    permissions: [...perms].sort(),
    mfa: { required: mfaRequired, enabled: !!u.mfa_enabled, verified: sessionMfaVerified, enrollCode: mfaRequired && !u.mfa_enabled && enrollNeedsEmailCode() },
  };
}

// Inscriptions ouvertes ? En production avec confirmation par e-mail, il faut un VRAI envoi (Brevo ou SMTP) :
// sinon le code n'arriverait jamais et l'étudiant resterait bloqué. Elles s'ouvrent seules dès que l'envoi est configuré.
export const registrationOpen = () =>
  config.allowRegistration && !(config.isProd && config.requireEmailVerification && !['brevo', 'smtp'].includes(mailProvider()));

// Référentiels publics nécessaires au formulaire d'inscription (aucune donnée personnelle)
router.get('/public-refs', (_req, res) => {
  res.json({
    open: registrationOpen(),
    programs: all('SELECT id, code, name FROM programs ORDER BY name'),
    levels: all('SELECT id, code, name FROM levels ORDER BY ord'),
    groups: all(
      `SELECT g.id, g.name, g.program_id, g.level_id FROM class_groups g JOIN academic_years ay ON ay.id = g.academic_year_id WHERE ay.is_current = 1 ORDER BY g.name`,
    ),
  });
});

// Matricule : 4 à 20 lettres, chiffres ou tirets, enregistré en majuscules. Vide ou absent = pas de matricule (null).
const MATRICULE_RE = /^[A-Za-z0-9-]{4,20}$/;
const MATRICULE_MSG = 'Matricule invalide (4 à 20 caractères alphanumériques)';
const optMatricule = z.preprocess((v) => (typeof v === 'string' ? v.trim() || null : v ?? null), z.string().regex(MATRICULE_RE, MATRICULE_MSG).nullable());

// ── Inscription : uniquement des comptes étudiants ; aucun champ de rôle n'est accepté ──
const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide').max(160),
  password: z.string().max(200),
  first_name: text(1, 80),
  last_name: text(1, 80),
  matricule: optMatricule,   // facultatif : l'étudiant peut l'ajouter plus tard dans Profil
  program_id: z.coerce.number().int().positive(),
  level_id: z.coerce.number().int().positive(),
  group_id: optId,
});

const PENDING_BODY = { pending: true, message: `Si cette adresse peut être utilisée, un code à 6 chiffres vient d'être envoyé (valable ${CODE_TTL_MIN} minutes). Saisis-le pour activer ton compte.` };

function sendVerification(userId: number, email: string, firstName: string) {
  const code = issueCode(userId, 'verify');
  if (!code) return;   // un code vient d'être envoyé : on n'en renvoie pas (la réponse reste identique)
  queueMail(email, `Ton code de confirmation UniConnect : ${code}`,
    `Bonjour ${firstName},\n\nTon code de confirmation UniConnect est :\n\n    ${code}\n\nIl est valable ${CODE_TTL_MIN} minutes. Saisis-le sur la page de confirmation pour activer ton compte.\nNe le communique à personne : l'équipe UniConnect ne te le demandera jamais.\n\nSi tu n'es pas à l'origine de cette inscription, ignore ce message : aucun compte ne sera activé.`);
  flushMailSoon();   // l'étudiant attend son code devant l'écran : envoi immédiat, sans attendre le planificateur
}

router.post('/register', registerLimiter, spamGuard((res) => res.status(202).json(PENDING_BODY), { timing: true }), (req, res) => {
  if (!registrationOpen()) throw new HttpError(403, config.allowRegistration ? 'Les inscriptions ouvriront dès que l’envoi des codes par e-mail sera configuré.' : 'Les inscriptions sont fermées', 'registration_closed');
  const body = parse(registerSchema, req.body);
  if (config.registrationDomain && !body.email.endsWith('@' + config.registrationDomain)) {
    throw badRequest(`Utilise ton adresse institutionnelle (@${config.registrationDomain})`);
  }
  const issues = passwordIssues(body.password);
  if (issues.length) throw new HttpError(422, 'Mot de passe trop faible', 'validation', { password: `Il doit contenir ${issues.join(', ')}` });
  const verify = config.requireEmailVerification;
  const matricule = body.matricule ? body.matricule.toUpperCase() : null;
  const program = get<any>('SELECT * FROM programs WHERE id = ?', body.program_id);
  const level = get<any>('SELECT * FROM levels WHERE id = ?', body.level_id);
  if (!program || !level) throw badRequest('Filière ou niveau inconnu');
  const year = get<any>('SELECT id FROM academic_years WHERE is_current = 1');
  if (body.group_id) {
    const g = get<any>('SELECT * FROM class_groups WHERE id = ?', body.group_id);
    if (!g || g.program_id !== program.id || g.level_id !== level.id) throw badRequest('Le groupe ne correspond pas à la filière et au niveau');
  }
  const hash = hashPassword(body.password); // toujours calculé : la durée ne révèle pas si le compte existe déjà
  const byEmail = get<any>('SELECT id, status, email, first_name FROM users WHERE email = ?', body.email);
  const byMatricule = matricule ? get<any>('SELECT id, status FROM users WHERE matricule = ?', matricule) : undefined;
  if (!verify) {
    if (byEmail) throw new HttpError(409, 'Un compte existe déjà avec cette adresse', 'conflict', { email: 'Adresse déjà utilisée' });
    if (byMatricule) throw new HttpError(409, 'Ce matricule est déjà associé à un compte', 'conflict', { matricule: 'Matricule déjà utilisé' });
  } else {
    // Un compte jamais confirmé ne bloque personne : l'inscription suivante le remplace (sinon on pourrait « squatter » l'adresse ou le matricule d'autrui).
    for (const e of [byEmail, byMatricule]) if (e && e.status === 'pending') run('DELETE FROM users WHERE id = ? AND status = ?', e.id, 'pending');
    const taken = (byEmail && byEmail.status !== 'pending') || (byMatricule && byMatricule.status !== 'pending');
    if (taken) {
      // Réponse identique à une inscription réussie : on ne révèle pas que l'adresse ou le matricule existent. Le titulaire est prévenu.
      if (byEmail && byEmail.status === 'active') queueMail(byEmail.email, 'Tentative d\'inscription avec ton adresse',
        `Bonjour ${byEmail.first_name},\n\nQuelqu'un vient d'essayer de créer un compte UniConnect avec ton adresse. Tu en as déjà un : connecte-toi, ou utilise « Mot de passe oublié ».\nSi ce n'était pas te, ignore ce message.`);
      audit(req, 'auth.register_duplicate', null, null, null, 'warning');
      return res.status(202).json(PENDING_BODY);
    }
  }
  const userId = tx(() => {
    const r = run(
      `INSERT INTO users(email, password_hash, first_name, last_name, status, matricule, program_id, level_id, group_id, department_id, academic_year_id, password_changed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      body.email, hash, body.first_name, body.last_name, verify ? 'pending' : 'active', matricule,
      program.id, level.id, body.group_id, program.department_id, year?.id ?? null, now(),
    );
    run("INSERT INTO user_roles(user_id, role_id) SELECT ?, id FROM roles WHERE code = 'student'", r.id);
    return r.id;
  });
  audit(req, 'auth.register', 'user', userId);
  if (verify) {
    sendVerification(userId, body.email, body.first_name);
    return res.status(202).json(PENDING_BODY);
  }
  const s = createSession(userId, req, true, ['student']);
  setSessionCookie(res, s.token, s.expires);
  res.status(201).json(meResponse(userId, true));
});

const INVALID_CODE = "Code incorrect ou expiré. Vérifie le code reçu par e-mail ou demande-en un nouveau.";
router.post('/verify-email', codeLimiter, (req, res) => {
  const { email, code } = parse(z.object({ email: z.string().trim().toLowerCase().max(160), code: z.string().trim().regex(/^\d{6}$/, 'Le code comporte 6 chiffres') }), req.body);
  const u = get<any>("SELECT id FROM users WHERE email = ? AND status = 'pending'", email);
  // même réponse que le compte existe ou non : pas d'énumération des comptes
  if (!u || !checkCode(u.id, 'verify', code)) throw new HttpError(400, INVALID_CODE, 'invalid_code');
  run("UPDATE users SET status = 'active', email_verified_at = ? WHERE id = ? AND status = 'pending'", now(), u.id);
  audit(req, 'auth.email_verified', 'user', u.id);
  res.json({ ok: true });
});

const SENT_AGAIN = { ok: true, message: `Si un compte en attente de confirmation existe pour cette adresse, un nouveau code vient d'être envoyé (un seul envoi par minute, valable ${CODE_TTL_MIN} minutes).` };
router.post('/resend-verification', mailLimiter, spamGuard((res) => res.json(SENT_AGAIN)), (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().max(160) }), req.body);
  const u = get<any>("SELECT id, email, first_name FROM users WHERE email = ? AND status = 'pending'", email);
  if (u) sendVerification(u.id, u.email, u.first_name);
  res.json(SENT_AGAIN);
});

// ── Connexion ──
const loginSchema = z.object({ email: z.string().trim().toLowerCase().max(160), password: z.string().max(200) });

router.post('/login', loginLimiter, loginPairLimiter, (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const u = get<any>('SELECT * FROM users WHERE email = ?', email);
  const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
  // Réponse strictement identique (statut, message, durée) pour : compte inconnu, mauvais mot de passe ET compte verrouillé,
  // afin qu'on ne puisse pas deviner quels comptes existent ou lesquels viennent d'être verrouillés.
  const fail = (reason: string, userId: number | null = null) => {
    run('INSERT INTO login_history(user_id, email, success, reason, ip, user_agent) VALUES (?,?,0,?,?,?)', userId, email, reason, req.ip, ua);
    throw new HttpError(401, LOGIN_FAILED, 'invalid_credentials');
  };
  if (!u) {
    verifyPassword(password, DUMMY_HASH);
    return fail('unknown_email');
  }
  if (u.locked_until && u.locked_until > now()) {
    verifyPassword(password, DUMMY_HASH); // même coût qu'une vérification réelle
    return fail('locked', u.id);
  }
  if (!verifyPassword(password, u.password_hash)) {
    const attempts = u.failed_logins + 1;
    if (attempts >= LOCK_AFTER) {
      run('UPDATE users SET failed_logins = 0, locked_until = ? WHERE id = ?', new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString(), u.id);
      audit(req, 'auth.locked', 'user', u.id, { attempts }, 'warning');
      publish('security.alert', { userId: u.id, title: 'Compte verrouillé temporairement', body: `${LOCK_AFTER} tentatives de connexion échouées.` });
    } else run('UPDATE users SET failed_logins = ? WHERE id = ?', attempts, u.id);
    return fail('bad_password', u.id);
  }
  if (u.status === 'pending') {
    run('INSERT INTO login_history(user_id, email, success, reason, ip, user_agent) VALUES (?,?,0,?,?,?)', u.id, email, 'email_not_verified', req.ip, ua);
    throw new HttpError(403, "Adresse e-mail non confirmée. Saisis le code reçu par e-mail, ou demande-en un nouveau.", 'email_not_verified');
  }
  if (u.status !== 'active') {
    run('INSERT INTO login_history(user_id, email, success, reason, ip, user_agent) VALUES (?,?,0,?,?,?)', u.id, email, 'suspended', req.ip, ua);
    throw new HttpError(403, 'Ce compte est suspendu. Contacte la scolarité.', 'suspended');
  }
  run('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?', u.id);
  const { roles } = loadPermissions(u.id);
  const sensitive = isSensitive(roles);
  const s = createSession(u.id, req, !sensitive, roles);
  setSessionCookie(res, s.token, s.expires);
  // Étudiant : le mot de passe tout juste saisi compte comme confirmation récente (activer Face ID / empreinte ne le redemande pas).
  // Enseignants, administrateurs et autres rôles : la confirmation reste exigée pour les opérations sensibles.
  if (roles.length === 1 && roles[0] === 'student') run('UPDATE sessions SET reauth_at = ? WHERE id = ?', now(), sha256(s.token));
  run('INSERT INTO login_history(user_id, email, success, reason, ip, user_agent) VALUES (?,?,1,?,?,?)', u.id, email, sensitive ? 'password_ok_mfa_pending' : 'ok', req.ip, ua);
  if (sensitive && !u.mfa_enabled && enrollNeedsEmailCode()) { sendEnrollCode(u.id, u.email, u.first_name); return res.json({ mfa: 'enroll', emailCode: true }); }
  if (sensitive) return res.json({ mfa: u.mfa_enabled ? 'verify' : 'enroll' });
  res.json(meResponse(u.id, true));
});

// ── MFA (TOTP) : enrôlement puis vérification ──
function requireSession(req) {
  if (!req.user) throw new HttpError(401, 'Authentification requise', 'unauthenticated');
}

function sendEnrollCode(userId: number, email: string, firstName: string) {
  const code = issueCode(userId, 'enroll');
  if (!code) return;   // un code vient d'être envoyé (un par minute)
  queueMail(email, `Ton code d'activation de la double authentification : ${code}`,
    `Bonjour ${firstName},\n\nQuelqu'un vient de saisir ton mot de passe pour activer la double authentification de ton compte UniConnect. Code d'activation :\n\n    ${code}\n\nIl est valable ${CODE_TTL_MIN} minutes. Si ce n'est pas te, ne le communique à personne et change ton mot de passe.`);
  flushMailSoon();
}

// Renvoie le code d'activation (un par minute) : utile si l'e-mail est arrivé en retard ou a expiré.
router.post('/mfa/enroll-code', mailLimiter, (req, res) => {
  requireSession(req);
  const u = get<any>('SELECT id, email, first_name, mfa_enabled FROM users WHERE id = ?', req.user!.id);
  if (!u.mfa_enabled && enrollNeedsEmailCode()) sendEnrollCode(u.id, u.email, u.first_name);
  res.json({ ok: true });
});

router.post('/mfa/setup', codeLimiter, async (req, res) => {
  requireSession(req);
  const u = get<any>('SELECT mfa_enabled, email FROM users WHERE id = ?', req.user!.id);
  if (!u.mfa_enabled && enrollNeedsEmailCode()) {
    const given = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!/^\d{6}$/.test(given) || !checkCode(req.user!.id, 'enroll', given)) {
      audit(req, 'auth.mfa_enroll_code_failed', 'user', req.user!.id, null, 'warning');
      throw new HttpError(403, "Saisis le code d'activation reçu par e-mail.", 'enroll_code_required');
    }
  }
  // Un secret actif ne peut être remplacé que depuis une session déjà vérifiée et réauthentifiée
  if (u.mfa_enabled && !(req.user!.mfaVerified && req.user!.reauthAt && Date.now() - Date.parse(req.user!.reauthAt) < 10 * 60_000)) {
    throw new HttpError(409, 'La vérification en deux étapes est déjà active', 'mfa_already_enabled');
  }
  const secret = newTotpSecret();
  run('UPDATE users SET mfa_secret = ?, mfa_enabled = 0 WHERE id = ?', sealSecret(secret), req.user!.id);
  const url = otpauthUrl(secret, u.email);
  const qr = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  audit(req, 'auth.mfa_setup_started', 'user', req.user!.id);
  res.json({ secret, otpauth: url, qrSvg: qr });
});

router.post('/mfa/verify', codeLimiter, (req, res) => {
  requireSession(req);
  const { code } = parse(z.object({ code: z.string().trim() }), req.body);
  const u = get<any>('SELECT mfa_secret, mfa_enabled FROM users WHERE id = ?', req.user!.id);
  if (!u.mfa_secret) throw badRequest("Configure d'abord la vérification en deux étapes");
  const plainSecret = openSecret(u.mfa_secret);
  if (!verifyTotp(plainSecret, code)) {
    audit(req, 'auth.mfa_failed', 'user', req.user!.id, null, 'warning');
    throw new HttpError(401, 'Code invalide ou expiré', 'invalid_code');
  }
  tx(() => {
    if (!u.mfa_enabled) run('UPDATE users SET mfa_enabled = 1 WHERE id = ?', req.user!.id);
    if (!isSealed(u.mfa_secret)) run('UPDATE users SET mfa_secret = ? WHERE id = ?', sealSecret(plainSecret), req.user!.id); // migration des anciens secrets en clair
    run('UPDATE sessions SET mfa_verified = 1, reauth_at = ? WHERE id = ?', now(), req.user!.sessionId);
  });
  audit(req, u.mfa_enabled ? 'auth.mfa_verified' : 'auth.mfa_enabled', 'user', req.user!.id);
  if (req.user!.mfaRequired) audit(req, 'auth.admin_login', 'user', req.user!.id, { roles: req.user!.roles });
  res.json(meResponse(req.user!.id, true));
});

// ── Session courante ──
// Sonde utilisée au chargement de l'interface : répond 200 aussi quand personne n'est connecté (visiteur des pages publiques),
// pour ne pas produire d'erreur 401 dans la console du navigateur à chaque première visite. /me reste strict (401 sans session).
router.get('/session', (req, res) => {
  if (!req.user) return res.json({ anonymous: true });
  res.json(meResponse(req.user.id, req.user.mfaVerified || !req.user.mfaRequired));
});

router.get('/me', (req, res) => {
  if (!req.user) throw new HttpError(401, 'Authentification requise', 'unauthenticated');
  res.json(meResponse(req.user.id, req.user.mfaVerified || !req.user.mfaRequired));
});

router.post('/logout', (req, res) => {
  if (req.user) run('UPDATE sessions SET revoked_at = ? WHERE id = ?', now(), req.user.sessionId);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

// ── Réauthentification (opérations sensibles) ──
router.post('/reauth', requireAuth, reauthLimiter, (req, res) => {
  const { password } = parse(z.object({ password: z.string().max(200) }), req.body);
  const u = get<any>('SELECT password_hash FROM users WHERE id = ?', req.user!.id);
  if (!verifyPassword(password, u.password_hash)) {
    audit(req, 'auth.reauth_failed', 'user', req.user!.id, null, 'warning');
    throw new HttpError(401, 'Mot de passe incorrect', 'invalid_credentials');
  }
  run('UPDATE sessions SET reauth_at = ? WHERE id = ?', now(), req.user!.sessionId);
  res.json({ ok: true, validUntil: new Date(Date.now() + 10 * 60_000).toISOString() });
});

// ── Mot de passe oublié / réinitialisation ──
const FORGOT_BODY = { ok: true, message: `Si un compte correspond à cette adresse, un code à 6 chiffres vient d'être envoyé (valable ${CODE_TTL_MIN} minutes).` };
router.post('/forgot', mailLimiter, spamGuard((res) => res.json(FORGOT_BODY)), (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().max(160) }), req.body);
  const u = get<any>("SELECT id, email FROM users WHERE email = ? AND status = 'active'", email);
  if (u) {
    const code = issueCode(u.id, 'reset');
    if (code) {
      queueMail(u.email, `Code pour réinitialiser ton mot de passe UniConnect : ${code}`,
        `Ton code pour choisir un nouveau mot de passe UniConnect est :\n\n    ${code}\n\nIl est valable ${CODE_TTL_MIN} minutes. Ne le communique à personne.\nSi tu n'es pas à l'origine de cette demande, ignore ce message : ton mot de passe ne change pas.`);
      audit(req, 'auth.reset_requested', 'user', u.id);
      flushMailSoon();
    }
  }
  // Réponse identique que le compte existe ou non (pas d'énumération des comptes)
  res.json(FORGOT_BODY);
});

router.post('/reset', resetLimiter, (req, res) => {
  const { email, code, password } = parse(z.object({ email: z.string().trim().toLowerCase().max(160), code: z.string().trim().regex(/^\d{6}$/, 'Le code comporte 6 chiffres'), password: z.string().max(200) }), req.body);
  const issues = passwordIssues(password);
  if (issues.length) throw new HttpError(422, 'Mot de passe trop faible', 'validation', { password: `Il doit contenir ${issues.join(', ')}` });   // avant le code : un mot de passe refusé ne consomme pas d'essai
  const u = get<any>("SELECT id FROM users WHERE email = ? AND status = 'active'", email);
  if (!u || !checkCode(u.id, 'reset', code)) throw new HttpError(400, INVALID_CODE, 'invalid_code');
  tx(() => {
    run('UPDATE users SET password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', hashPassword(password), now(), u.id);
    run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', now(), u.id);
  });
  audit(req, 'auth.password_reset', 'user', u.id, null, 'warning');
  publish('security.alert', { userId: u.id, title: 'Mot de passe réinitialisé', body: 'Toutes tes sessions ont été fermées.' });
  res.json({ ok: true });
});

router.post('/password', requireAuth, passwordLimiter, (req, res) => {
  const { current, next } = parse(z.object({ current: z.string().max(200), next: z.string().max(200) }), req.body);
  const u = get<any>('SELECT password_hash FROM users WHERE id = ?', req.user!.id);
  if (!verifyPassword(current, u.password_hash)) throw new HttpError(401, 'Mot de passe actuel incorrect', 'invalid_credentials');
  const issues = passwordIssues(next);
  if (issues.length) throw new HttpError(422, 'Mot de passe trop faible', 'validation', { next: `Il doit contenir ${issues.join(', ')}` });
  tx(() => {
    run('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?', hashPassword(next), now(), req.user!.id);
    run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL', now(), req.user!.id, req.user!.sessionId);
  });
  audit(req, 'auth.password_changed', 'user', req.user!.id);
  publish('security.alert', { userId: req.user!.id, title: 'Mot de passe modifié', body: 'Tes autres sessions ont été fermées.' });
  res.json({ ok: true });
});

// ── Sessions et historique de connexion ──
router.get('/sessions', requireAuth, (req, res) => {
  const rows = all<any>(
    `SELECT id, created_at, last_used_at, expires_at, ip, user_agent FROM sessions
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC`,
    req.user!.id, now(),
  );
  res.json(rows.map((s) => ({ ...s, id: s.id.slice(0, 16), current: s.id === req.user!.sessionId })));
});

router.delete('/sessions/:prefix', requireAuth, (req, res) => {
  const prefix = String(req.params.prefix).replace(/[^a-f0-9]/g, '');
  if (prefix.length !== 16) throw badRequest('Session invalide');
  const r = run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND substr(id,1,16) = ? AND revoked_at IS NULL', now(), req.user!.id, prefix);
  audit(req, 'auth.session_revoked', 'user', req.user!.id);
  res.json({ ok: r.changes > 0 });
});

router.get('/history', requireAuth, (req, res) => {
  res.json(all('SELECT success, reason, ip, user_agent, created_at FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 30', req.user!.id));
});

// ── Profil ──
const profileSchema = z.object({
  first_name: text(1, 80).optional(),
  last_name: text(1, 80).optional(),
  bio: optText(500),
  phone: optText(30),
  show_online: z.boolean().optional(),
  avatar_file_id: optId.optional(),
});

// Un étudiant dont la filière n'a jamais été renseignée peut la choisir une fois (comme à l'inscription) ; ensuite seule l'administration la modifie.
router.post('/profile/academic', requireAuth, (req, res) => {
  const u = get<any>('SELECT program_id FROM users WHERE id = ?', req.user!.id);
  if (u.program_id != null) throw new HttpError(409, "Ta filière est déjà renseignée : demande un changement à la scolarité.", 'already_set');
  if (!(req.user!.roles.length === 1 && req.user!.roles[0] === 'student')) throw new HttpError(403, 'Réservé aux comptes étudiants', 'forbidden');
  const b = parse(z.object({ program_id: z.coerce.number().int().positive(), level_id: z.coerce.number().int().positive(), group_id: optId }), req.body);
  const program = get<any>('SELECT * FROM programs WHERE id = ?', b.program_id);
  const level = get<any>('SELECT * FROM levels WHERE id = ?', b.level_id);
  if (!program || !level) throw badRequest('Filière ou niveau inconnu');
  if (b.group_id) {
    const g = get<any>('SELECT * FROM class_groups WHERE id = ?', b.group_id);
    if (!g || g.program_id !== program.id || g.level_id !== level.id) throw badRequest('Le groupe ne correspond pas à la filière et au niveau');
  }
  const year = get<any>('SELECT id FROM academic_years WHERE is_current = 1');
  run('UPDATE users SET program_id = ?, level_id = ?, group_id = ?, department_id = ?, academic_year_id = COALESCE(academic_year_id, ?), updated_at = ? WHERE id = ? AND program_id IS NULL',
    program.id, level.id, b.group_id ?? null, program.department_id, year?.id ?? null, now(), req.user!.id);
  audit(req, 'auth.academic_set', 'user', req.user!.id, { program: program.id, level: level.id, group: b.group_id ?? null });
  res.json(meResponse(req.user!.id, true));
});

// Un étudiant inscrit sans matricule peut l'ajouter une fois ; ensuite seule la scolarité le modifie
// (le matricule sert à rattacher les inscriptions importées et figure sur la carte étudiante).
router.post('/profile/matricule', requireAuth, profileLimiter, (req, res) => {
  if (!req.user!.roles.includes('student')) throw new HttpError(403, 'Réservé aux comptes étudiants', 'forbidden');
  const u = get<any>('SELECT matricule FROM users WHERE id = ?', req.user!.id);
  if (u.matricule) throw new HttpError(409, 'Ton matricule est déjà renseigné : demande une correction à la scolarité.', 'already_set');
  const { matricule } = parse(z.object({ matricule: z.string().trim().regex(MATRICULE_RE, MATRICULE_MSG) }), req.body);
  const value = matricule.toUpperCase();
  const other = get<any>('SELECT id, status FROM users WHERE matricule = ? AND id != ?', value, req.user!.id);
  if (other && other.status === 'pending') run("UPDATE users SET matricule = NULL WHERE id = ? AND status = 'pending'", other.id);   // une inscription jamais confirmée ne bloque personne
  else if (other) {
    audit(req, 'auth.matricule_conflict', 'user', req.user!.id, null, 'warning');
    throw new HttpError(409, 'Ce matricule est déjà associé à un autre compte. Vérifie-le, ou contacte la scolarité.', 'conflict', { matricule: 'Matricule déjà utilisé' });
  }
  run('UPDATE users SET matricule = ?, updated_at = ? WHERE id = ? AND matricule IS NULL', value, now(), req.user!.id);
  audit(req, 'auth.matricule_set', 'user', req.user!.id, { matricule: value });
  res.json(meResponse(req.user!.id, true));
});

router.patch('/profile', requireAuth, (req, res) => {
  const b = parse(profileSchema, req.body);
  if (b.avatar_file_id) {
    const f = get<any>('SELECT * FROM files WHERE id = ? AND owner_id = ? AND scope = ?', b.avatar_file_id, req.user!.id, 'avatar');
    if (!f) throw badRequest('Photo invalide');
    run('UPDATE files SET scope_id = ? WHERE id = ?', req.user!.id, f.id);
  }
  const fields = Object.entries(b).filter(([, v]) => v !== undefined);
  if (fields.length) {
    run(
      `UPDATE users SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      ...fields.map(([, v]) => v), now(), req.user!.id,
    );
  }
  res.json(meResponse(req.user!.id, true));
});

router.post('/onboarding', requireAuth, (req, res) => {
  const { done } = parse(z.object({ done: z.boolean() }), req.body);
  run('UPDATE users SET onboarded_at = ? WHERE id = ?', done ? now() : null, req.user!.id);
  res.json({ ok: true });
});

// ── Préférences de notification ──
router.get('/notification-prefs', requireAuth, (req, res) => {
  const rows = new Map(all<any>('SELECT * FROM notification_prefs WHERE user_id = ?', req.user!.id).map((r) => [r.category, r]));
  res.json(Object.entries(NOTIFICATION_CATEGORIES).map(([category, label]) => ({
    category, label, in_app: rows.get(category)?.in_app ?? 1, email: rows.get(category)?.email ?? 0, push: rows.get(category)?.push ?? 1, digest: rows.get(category)?.digest ?? 0, locked: category === 'security',
  })));
});

// Plages de silence et plafond de notifications push par heure
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
router.get('/notification-settings', requireAuth, (req, res) => {
  res.json(get<any>('SELECT quiet_from, quiet_to, utc_offset_min, push_max_per_hour FROM notification_settings WHERE user_id = ?', req.user!.id) ?? { quiet_from: null, quiet_to: null, utc_offset_min: 0, push_max_per_hour: 6 });
});
router.put('/notification-settings', requireAuth, (req, res) => {
  const b = parse(z.object({
    quiet_from: z.string().regex(HHMM, 'Heure invalide (HH:MM)').nullable(), quiet_to: z.string().regex(HHMM, 'Heure invalide (HH:MM)').nullable(),
    utc_offset_min: z.number().int().min(-720).max(840).default(0), push_max_per_hour: z.number().int().min(1).max(30).default(6),
  }).refine((v) => (v.quiet_from === null) === (v.quiet_to === null), 'Indique le début ET la fin de la plage de silence'), req.body);
  run(`INSERT INTO notification_settings(user_id, quiet_from, quiet_to, utc_offset_min, push_max_per_hour) VALUES (?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, utc_offset_min = excluded.utc_offset_min, push_max_per_hour = excluded.push_max_per_hour`,
    req.user!.id, b.quiet_from, b.quiet_to, b.utc_offset_min, b.push_max_per_hour);
  res.json({ ok: true });
});

// « Ne pas déranger » : l'étudiant (ou l'enseignant) le règle lui-même — interrupteur manuel et/ou automatique pendant ses cours
router.get('/dnd', requireAuth, (req, res) => {
  const s = dndSettingsOf(req.user!.id);
  const st = dndState(req.user!.id);
  res.json({ manual: !!s?.dnd_manual, in_class: !!s?.dnd_in_class, allow_urgent: s ? !!s.dnd_allow_urgent : true, buffer_min: s?.dnd_buffer_min ?? 5, active: st.active, reason: st.reason, until: st.until ?? null });
});
router.put('/dnd', requireAuth, (req, res) => {
  const b = parse(z.object({ manual: z.boolean().optional(), in_class: z.boolean().optional(), allow_urgent: z.boolean().optional(), buffer_min: z.number().int().min(0).max(30).optional() }), req.body);
  run('INSERT INTO notification_settings(user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING', req.user!.id);
  const set: [string, number][] = [];
  if (b.manual !== undefined) set.push(['dnd_manual', b.manual ? 1 : 0]);
  if (b.in_class !== undefined) set.push(['dnd_in_class', b.in_class ? 1 : 0]);
  if (b.allow_urgent !== undefined) set.push(['dnd_allow_urgent', b.allow_urgent ? 1 : 0]);
  if (b.buffer_min !== undefined) set.push(['dnd_buffer_min', b.buffer_min]);
  if (set.length) run(`UPDATE notification_settings SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE user_id = ?`, ...set.map(([, v]) => v), req.user!.id);
  const s = dndSettingsOf(req.user!.id)!;
  const st = dndState(req.user!.id);
  res.json({ manual: !!s.dnd_manual, in_class: !!s.dnd_in_class, allow_urgent: !!s.dnd_allow_urgent, buffer_min: s.dnd_buffer_min, active: st.active, reason: st.reason, until: st.until ?? null });
});

router.put('/notification-prefs', requireAuth, (req, res) => {
  const items = parse(z.array(z.object({ category: z.string(), in_app: z.boolean(), email: z.boolean(), push: z.boolean().default(true), digest: z.boolean().default(false) })).max(30), req.body);
  tx(() => {
    for (const p of items) {
      if (!(p.category in NOTIFICATION_CATEGORIES)) continue;
      run(
        `INSERT INTO notification_prefs(user_id, category, in_app, email, push, digest) VALUES (?,?,?,?,?,?)
         ON CONFLICT(user_id, category) DO UPDATE SET in_app = excluded.in_app, email = excluded.email, push = excluded.push, digest = excluded.digest`,
        req.user!.id, p.category, p.category === 'security' ? 1 : p.in_app ? 1 : 0, p.email ? 1 : 0, p.category === 'security' ? 1 : p.push ? 1 : 0, p.category === 'security' ? 0 : p.digest ? 1 : 0,
      );
    }
  });
  res.json({ ok: true });
});
