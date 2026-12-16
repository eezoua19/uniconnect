import type { Request, Response, NextFunction } from 'express';
import { all, get, run, now } from '../db.ts';
import { config } from '../config.ts';
import { randomToken, sha256 } from './security.ts';
import { HttpError, forbidden } from './http.ts';

export const SESSION_COOKIE = 'uc_session';

export interface AuthUser {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  status: string;
  matricule: string | null;
  program_id: number | null;
  level_id: number | null;
  group_id: number | null;
  department_id: number | null;
  academic_year_id: number | null;
  mfa_enabled: number;
  onboarded_at: string | null;
  roles: string[];
  permissions: Set<string>;
  primaryRole: string;
  sessionId: string;
  mfaVerified: boolean;
  mfaRequired: boolean;
  reauthAt: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const ROLE_RANK: Record<string, number> = { student: 10, teacher: 20, secretary: 24, communication: 26, officer: 30, admin: 40, superadmin: 50 };

export function loadPermissions(userId: number) {
  const roles = all<{ code: string }>(
    'SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.rank DESC',
    userId,
  ).map((r) => r.code);
  const perms = new Set(
    all<{ code: string }>(
      `SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = ?`,
      userId,
    ).map((r) => r.code),
  );
  for (const row of all<{ code: string; effect: string }>(
    'SELECT p.code, up.effect FROM user_permissions up JOIN permissions p ON p.id = up.permission_id WHERE up.user_id = ?',
    userId,
  )) {
    if (row.effect === 'grant') perms.add(row.code);
    else perms.delete(row.code);
  }
  return { roles, perms };
}

export function isSensitive(roles: string[]) {
  return roles.some((r) => config.mfaRequiredRoles.includes(r));
}

export function createSession(userId: number, req: Request, mfaVerified: boolean, roles: string[]) {
  const token = randomToken(32);
  const hours = isSensitive(roles) ? config.sensitiveSessionHours : config.sessionDays * 24;
  const expires = new Date(Date.now() + hours * 3600_000).toISOString();
  run(
    'INSERT INTO sessions(id, user_id, expires_at, last_used_at, ip, user_agent, mfa_verified) VALUES (?,?,?,?,?,?,?)',
    sha256(token), userId, expires, now(), req.ip ?? null, String(req.headers['user-agent'] ?? '').slice(0, 300), mfaVerified ? 1 : 0,
  );
  return { token, expires };
}

export function setSessionCookie(res: Response, token: string, expires: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    expires: new Date(expires),
    path: '/',
  });
}

export function resolveSession(token: string | undefined): AuthUser | undefined {
  if (!token || token.length > 100) return undefined;
  const sid = sha256(token);
  const s = get<any>(
    `SELECT s.id, s.user_id, s.expires_at, s.revoked_at, s.mfa_verified, s.reauth_at, s.last_used_at, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    sid,
  );
  if (!s || s.revoked_at || s.expires_at < now() || s.status !== 'active') return undefined;
  // Mise à jour de l'activité au plus une fois par minute pour limiter les écritures
  if (!s.last_used_at || Date.now() - Date.parse(s.last_used_at) > 60_000) {
    run('UPDATE sessions SET last_used_at = ? WHERE id = ?', now(), sid);
    run('UPDATE users SET last_seen_at = ? WHERE id = ?', now(), s.user_id);
  }
  const { roles, perms } = loadPermissions(s.user_id);
  const mfaRequired = isSensitive(roles);
  return {
    id: s.user_id,
    email: s.email,
    first_name: s.first_name,
    last_name: s.last_name,
    status: s.status,
    matricule: s.matricule,
    program_id: s.program_id,
    level_id: s.level_id,
    group_id: s.group_id,
    department_id: s.department_id,
    academic_year_id: s.academic_year_id,
    mfa_enabled: s.mfa_enabled,
    onboarded_at: s.onboarded_at,
    roles,
    permissions: perms,
    primaryRole: roles[0] ?? 'student',
    sessionId: sid,
    mfaVerified: !!s.mfa_verified,
    mfaRequired,
    reauthAt: s.reauth_at,
  };
}

/** Attache l'utilisateur à la requête si la session est valide. */
export function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  req.user = resolveSession(req.cookies?.[SESSION_COOKIE]);
  next();
}

/** Exige une session complète (MFA validée si le rôle l'impose). */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw new HttpError(401, 'Authentification requise', 'unauthenticated');
  if (req.user.mfaRequired && !req.user.mfaVerified) throw new HttpError(401, 'Vérification en deux étapes requise', 'mfa_required');
  next();
}

export function can(user: AuthUser | undefined, perm: string) {
  return !!user && user.permissions.has(perm);
}

export function requirePerm(...perms: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    requireAuth(req, res, () => {
      if (!perms.some((p) => req.user!.permissions.has(p))) throw forbidden();
      next();
    });
  };
}

/** Opérations sensibles : confirmation du mot de passe dans les 10 dernières minutes. */
export function requireRecentReauth(req: Request, _res: Response, next: NextFunction) {
  const at = req.user?.reauthAt;
  if (!at || Date.now() - Date.parse(at) > 10 * 60_000) {
    throw new HttpError(428, 'Confirmez votre mot de passe pour poursuivre cette opération sensible', 'reauth_required');
  }
  next();
}

export function roleRank(roles: string[]) {
  return Math.max(0, ...roles.map((r) => ROLE_RANK[r] ?? 0));
}

export function publicUser(u: any) {
  if (!u) return null;
  return { id: u.id, first_name: u.first_name, last_name: u.last_name, avatar_file_id: u.avatar_file_id ?? null };
}
