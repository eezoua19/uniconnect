import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
  generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { all, get, run, now } from '../db.ts';
import { config } from '../config.ts';
import { createSession, setSessionCookie, requireAuth, requireRecentReauth, loadPermissions } from '../lib/auth.ts';
import { HttpError, parse, badRequest } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { randomToken } from '../lib/security.ts';
import { meResponse } from './auth.ts';

/**
 * Connexion par Face ID / empreinte / code de l'appareil (WebAuthn).
 * Réservée aux comptes ÉTUDIANT actifs (adresse e-mail confirmée) : les rôles à privilèges gardent mot de passe + double authentification.
 * Le serveur ne reçoit jamais le visage ni l'empreinte : l'appareil les vérifie lui-même et signe un défi.
 */
export const router = Router();

const isTest = process.env.NODE_ENV === 'test';
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: isTest ? 1000 : 30, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Trop de tentatives. Réessayez dans quelques minutes.' } } });

const rpID = () => new URL(config.publicUrl).hostname;
const origin = () => new URL(config.publicUrl).origin;
const FAILED = 'Connexion biométrique impossible. Utilisez votre e-mail et votre mot de passe.';

// Défis à usage unique, valables 5 minutes, gardés en mémoire (un seul serveur)
const challenges = new Map<string, { challenge: string; type: 'register' | 'login'; userId: number | null; exp: number }>();
function putChallenge(challenge: string, type: 'register' | 'login', userId: number | null) {
  const t = Date.now();
  for (const [k, v] of challenges) if (v.exp < t) challenges.delete(k);
  if (challenges.size > 5000) challenges.clear();   // garde-fou contre un remplissage abusif
  const id = randomToken(24);
  challenges.set(id, { challenge, type, userId, exp: t + 5 * 60_000 });
  return id;
}
function takeChallenge(id: unknown, type: 'register' | 'login', userId: number | null) {
  const c = typeof id === 'string' ? challenges.get(id) : undefined;
  if (typeof id === 'string') challenges.delete(id);   // jamais deux essais avec le même défi
  if (!c || c.exp < Date.now() || c.type !== type || c.userId !== userId) return null;
  return c.challenge;
}

/** Étudiant « proprement inscrit » : compte actif (e-mail confirmé) dont le seul rôle est étudiant. */
function eligible(userId: number) {
  const u = get<any>('SELECT status, locked_until FROM users WHERE id = ?', userId);
  if (!u || u.status !== 'active') return false;
  const { roles } = loadPermissions(userId);
  return roles.length === 1 && roles[0] === 'student';
}


router.get('/', requireAuth, (req, res) => {
  const list = all<any>('SELECT id, name, device_type, backed_up, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at', req.user!.id);
  res.json({ eligible: eligible(req.user!.id), credentials: list.map((c) => ({ ...c, backed_up: !!c.backed_up, short: c.id.slice(0, 8) })) });
});

router.post('/register/options', requireAuth, limiter, requireRecentReauth, async (req, res) => {
  const uid = req.user!.id;
  if (!eligible(uid)) throw new HttpError(403, 'La connexion par Face ID ou empreinte est réservée aux comptes étudiants actifs.', 'passkey_not_eligible');
  if ((get<any>('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', uid)).n >= 5) throw new HttpError(409, 'Cinq appareils au maximum : retirez-en un avant d’en ajouter.', 'passkey_limit');
  const existing = all<any>('SELECT id, transports FROM passkeys WHERE user_id = ?', uid);
  const options = await generateRegistrationOptions({
    rpName: 'UniConnect', rpID: rpID(), userName: req.user!.email, userDisplayName: `${req.user!.first_name} ${req.user!.last_name}`,
    userID: new TextEncoder().encode(`uc-${uid}`), attestationType: 'none', timeout: 60_000,
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' },
  });
  res.json({ challenge_id: putChallenge(options.challenge, 'register', uid), options });
});

router.post('/register/verify', requireAuth, limiter, async (req, res) => {
  const uid = req.user!.id;
  const b = parse(z.object({ challenge_id: z.string().max(80), response: z.any(), name: z.string().trim().max(60).optional() }), req.body);
  if (!eligible(uid)) throw new HttpError(403, 'Compte non éligible', 'passkey_not_eligible');
  const expected = takeChallenge(b.challenge_id, 'register', uid);
  if (!expected) throw badRequest('Demande expirée : recommencez.');
  let v;
  try {
    v = await verifyRegistrationResponse({ response: b.response, expectedChallenge: expected, expectedOrigin: origin(), expectedRPID: rpID(), requireUserVerification: true });
  } catch { throw badRequest('Cet appareil n’a pas pu être enregistré.'); }
  if (!v.verified || !v.registrationInfo) throw badRequest('Cet appareil n’a pas pu être enregistré.');
  const { credential, credentialDeviceType, credentialBackedUp } = v.registrationInfo;
  if (get('SELECT 1 FROM passkeys WHERE id = ?', credential.id)) throw new HttpError(409, 'Cet appareil est déjà enregistré.', 'passkey_exists');
  const name = (b.name || 'Cet appareil').slice(0, 60);
  run('INSERT INTO passkeys(id, user_id, public_key, counter, transports, name, device_type, backed_up) VALUES (?,?,?,?,?,?,?,?)',
    credential.id, uid, credential.publicKey, credential.counter, credential.transports ? JSON.stringify(credential.transports) : null, name, credentialDeviceType, credentialBackedUp ? 1 : 0);
  audit(req, 'auth.passkey_added', 'user', uid, { name });
  res.status(201).json({ ok: true });
});

router.delete('/:id', requireAuth, requireRecentReauth, (req, res) => {
  const r = run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', String(req.params.id).slice(0, 300), req.user!.id);
  if (!r.changes) throw new HttpError(404, 'Appareil introuvable', 'not_found');
  audit(req, 'auth.passkey_removed', 'user', req.user!.id);
  res.json({ ok: true });
});

// Connexion : sans saisir d'identifiant (clé « découvrable » : l'appareil propose le compte)
router.post('/login/options', limiter, async (_req, res) => {
  const options = await generateAuthenticationOptions({ rpID: rpID(), userVerification: 'required', timeout: 60_000 });
  res.json({ challenge_id: putChallenge(options.challenge, 'login', null), options });
});

router.post('/login/verify', limiter, async (req, res) => {
  const b = parse(z.object({ challenge_id: z.string().max(80), response: z.any() }), req.body);
  const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
  const fail = (userId: number | null = null): never => {
    run('INSERT INTO login_history(user_id, email, success, reason, ip, user_agent) VALUES (?,?,0,?,?,?)', userId, '', 'passkey_failed', req.ip, ua);
    throw new HttpError(401, FAILED, 'passkey_failed');
  };
  const expected = takeChallenge(b.challenge_id, 'login', null);
  const cred = typeof b.response?.id === 'string' ? get<any>('SELECT * FROM passkeys WHERE id = ?', b.response.id.slice(0, 300)) : undefined;
  if (!expected || !cred) return fail();
  const u = get<any>('SELECT * FROM users WHERE id = ?', cred.user_id);
  if (!u || u.status !== 'active' || (u.locked_until && u.locked_until > now()) || !eligible(u.id)) return fail(u?.id ?? null);
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response: b.response, expectedChallenge: expected, expectedOrigin: origin(), expectedRPID: rpID(), requireUserVerification: true,
      credential: { id: cred.id, publicKey: new Uint8Array(cred.public_key), counter: cred.counter, transports: cred.transports ? JSON.parse(cred.transports) : undefined },
    });
  } catch { return fail(u.id); }
  if (!v.verified) return fail(u.id);
  run('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?', v.authenticationInfo.newCounter, now(), cred.id);
  run('UPDATE users SET failed_logins = 0 WHERE id = ?', u.id);
  const { roles } = loadPermissions(u.id);
  const s = createSession(u.id, req, true, roles);
  setSessionCookie(res, s.token, s.expires);
  run('INSERT INTO login_history(user_id, email, success, reason, ip, user_agent) VALUES (?,?,1,?,?,?)', u.id, u.email, 'passkey_ok', req.ip, ua);
  audit(req, 'auth.passkey_login', 'user', u.id, { passkey: cred.name });
  res.json(meResponse(u.id, true));
});

