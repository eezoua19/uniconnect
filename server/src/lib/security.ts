import { config } from '../config.ts';
import crypto from 'node:crypto';

// ── Mots de passe : scrypt (N=2^15, r=8, p=1), sel aléatoire 16 octets ──
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, n, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const key = Buffer.from(keyB64, 'base64');
  const derived = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), key.length, { ...SCRYPT, N: Number(n) });
  return crypto.timingSafeEqual(key, derived);
}

// Hachage factice pour égaliser le temps de réponse quand l'e-mail n'existe pas
export const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

export function passwordIssues(pw: string): string[] {
  const issues: string[] = [];
  if (pw.length < 10) issues.push('au moins 10 caractères');
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw)) issues.push('des minuscules et des majuscules');
  if (!/\d/.test(pw)) issues.push('au moins un chiffre');
  return issues;
}

// ── Jetons opaques ──
export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}
export function sha256(input: string | Buffer) {
  return crypto.createHash('sha256').update(input).digest('hex');
}
export function hmac(secret: string, data: string) {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

// ── TOTP (RFC 6238) ──
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string) {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const idx = B32.indexOf(c);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
export function newTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}
export function totp(secret: string, at = Date.now(), step = 30) {
  const counter = Math.floor(at / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}
export function verifyTotp(secret: string, code: string, window = 1) {
  if (!/^\d{6}$/.test(code)) return false;
  for (let w = -window; w <= window; w++) {
    const expected = totp(secret, Date.now() + w * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))) return true;
  }
  return false;
}
export function otpauthUrl(secret: string, label: string, issuer = 'UniConnect') {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&period=30&digits=6`;
}

// ── Code tournant (UniPrésence) : HMAC(secret, fenêtre) → 6 caractères ──
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function rotatingCode(secret: string, windowIndex: number) {
  const h = hmac(secret, `w:${windowIndex}`);
  let out = '';
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[h[i] % CODE_ALPHABET.length];
  return out;
}
export function shortCode(len = 10) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/** Échappe le texte destiné à du HTML généré côté serveur (e-mails, exports). */
export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ── Chiffrement au repos des secrets (secret TOTP) : AES-256-GCM, clé dérivée de APP_SECRET ──
// Format : enc:v1:<iv>.<tag>.<texte chiffré> (base64url). Une valeur sans ce préfixe est un ancien secret en clair,
// encore lisible et rechiffré à sa prochaine écriture. APP_SECRET est OBLIGATOIRE en production (voir assertSecretsConfigured).
const SEAL_PREFIX = 'enc:v1:';
const DEV_SECRET = 'uniconnect-dev-only-not-a-secret';
function sealKey() {
  const raw = config.appSecret || DEV_SECRET;
  return crypto.scryptSync(raw, 'uniconnect/seal/v1', 32);
}
export function sealSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', sealKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `${SEAL_PREFIX}${[iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.')}`;
}
export function openSecret(stored: string): string {
  if (!stored.startsWith(SEAL_PREFIX)) return stored; // ancien secret en clair
  const [iv, tag, ct] = stored.slice(SEAL_PREFIX.length).split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', sealKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}
export const isSealed = (stored: string) => stored.startsWith(SEAL_PREFIX);
/** Refuse de démarrer en production sans secret applicatif robuste (sinon la clé serait publique : celle du dépôt). */
export function assertSecretsConfigured() {
  if (config.isProd && config.appSecret.length < 32) {
    throw new Error("APP_SECRET est obligatoire en production (au moins 32 caractères aléatoires, par ex. `openssl rand -base64 48`).");
  }
}

/** NODE_ENV=test désactive les limites de débit : refus de démarrer ainsi sur une adresse publique (erreur de configuration probable). */
export function assertSafeEnvironment() {
  const host = (() => { try { return new URL(config.publicUrl).hostname; } catch { return ''; } })();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost') || host.endsWith('.test');
  if (config.env === 'test' && !local) {
    throw new Error(`NODE_ENV=test désactive les protections contre les abus : refusé pour l'adresse publique ${config.publicUrl}. Utilisez NODE_ENV=production.`);
  }
}
