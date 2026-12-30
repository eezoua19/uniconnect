import crypto from 'node:crypto';
import { get, run, now } from '../db.ts';
import { config } from '../config.ts';

/**
 * Codes à 6 chiffres envoyés par e-mail (confirmation d'inscription, mot de passe oublié).
 * - tirage cryptographique (crypto.randomInt), jamais conservé en clair (condensé HMAC lié au compte et à l'usage) ;
 * - valable CODE_TTL_MIN minutes, UN SEUL code actif par compte et par usage (un nouveau code invalide l'ancien) ;
 * - 5 essais ratés au maximum, puis le code est détruit (1 000 000 de possibilités × 5 essais × limite de débit par IP) ;
 * - au plus un envoi par minute et par compte (les envois en trop sont ignorés SANS que la réponse change : aucune fuite sur l'existence du compte).
 */
export const CODE_TTL_MIN = 10;
export const MAX_ATTEMPTS = 5;
export const RESEND_SECONDS = 60;
export type Purpose = 'verify' | 'reset' | 'enroll';

const hashCode = (purpose: Purpose, userId: number, code: string) =>
  crypto.createHmac('sha256', config.appSecret || 'uniconnect-dev-only-not-a-secret').update(`${purpose}:${userId}:${code}`).digest('hex');

/** Crée un code ; renvoie `null` si un code vient d'être envoyé (délai de renvoi). */
export function issueCode(userId: number, purpose: Purpose): string | null {
  const last = get<{ created_at: string }>('SELECT created_at FROM auth_codes WHERE user_id = ? AND purpose = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1', userId, purpose);
  if (last && Date.now() - Date.parse(last.created_at) < RESEND_SECONDS * 1000) return null;
  run('UPDATE auth_codes SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL', now(), userId, purpose);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  run('INSERT INTO auth_codes(user_id, purpose, code_hash, expires_at) VALUES (?,?,?,?)', userId, purpose, hashCode(purpose, userId, code), new Date(Date.now() + CODE_TTL_MIN * 60_000).toISOString());
  return code;
}

/** Vérifie et CONSOMME le code. Un mauvais essai est compté ; au 5ᵉ, le code est détruit. */
export function checkCode(userId: number, purpose: Purpose, code: string): boolean {
  const row = get<any>('SELECT * FROM auth_codes WHERE user_id = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1', userId, purpose, now());
  if (!row) return false;
  const expected = Buffer.from(row.code_hash, 'hex'); const given = Buffer.from(hashCode(purpose, userId, code), 'hex');
  if (expected.length === given.length && crypto.timingSafeEqual(expected, given)) {
    run('UPDATE auth_codes SET used_at = ? WHERE id = ?', now(), row.id);
    return true;
  }
  const attempts = row.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) run('UPDATE auth_codes SET attempts = ?, used_at = ? WHERE id = ?', attempts, now(), row.id);
  else run('UPDATE auth_codes SET attempts = ? WHERE id = ?', attempts, row.id);
  return false;
}
