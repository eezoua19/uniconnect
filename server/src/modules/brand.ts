import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { all, run, tx, now } from '../db.ts';
import { requireAuth, requireRecentReauth } from '../lib/auth.ts';
import { parse, forbidden, HttpError } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';

/**
 * Identité visuelle : le Super Administrateur remplace le logo ; il change PARTOUT (barre latérale, connexion, carte étudiante,
 * onglet du navigateur, icône d'installation de l'application, notifications push) car toutes ces images viennent des mêmes adresses
 * /icons/*.png, servies ici quand un logo personnalisé existe (sinon les fichiers d'origine).
 *
 * Sécurité : le navigateur du Super Administrateur fabrique trois PNG carrés (512 px, 192 px, 512 px « maskable ») ; le serveur NE FAIT
 * CONFIANCE À RIEN : il vérifie la signature PNG, les dimensions exactes et la taille, et ne sert ces octets qu'en `image/png`
 * (jamais de SVG ni de HTML). Réservé au rôle superadmin, mot de passe récent exigé, tout est tracé dans le journal d'audit.
 */
export const router = Router();
export const brandAssets = Router();    // monté à la racine : /icons/*.png

const SPEC = {
  any512: { w: 512, max: 250_000 },
  any192: { w: 192, max: 80_000 },
  maskable512: { w: 512, max: 250_000 },
} as const;
type Key = keyof typeof SPEC;
const KEYS = Object.keys(SPEC) as Key[];
const setting = (k: Key) => `brand_${k}`;

function requireSuperadmin(req: Request, _res: Response, next: NextFunction) {
  requireAuth(req, _res, () => {
    if (!req.user!.roles.includes('superadmin')) throw forbidden('Seul le Super Administrateur peut modifier le logo');
    next();
  });
}

/** Vérifie une image PNG : signature, premier bloc IHDR, dimensions carrées exactes, taille maximale. Renvoie les octets. */
export function checkPng(b64: string, key: Key): Buffer {
  const spec = SPEC[key];
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new HttpError(422, `Image « ${key} » : encodage invalide`, 'logo_invalid');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > spec.max) throw new HttpError(422, `Image « ${key} » trop lourde (${Math.round(buf.length / 1000)} ko, maximum ${Math.round(spec.max / 1000)} ko) : utilisez un logo plus simple`, 'logo_too_big');
  if (buf.length < 100 || !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || buf.toString('latin1', 12, 16) !== 'IHDR')
    throw new HttpError(422, `Image « ${key} » : ce n'est pas un PNG valide`, 'logo_invalid');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w !== spec.w || h !== spec.w) throw new HttpError(422, `Image « ${key} » : ${spec.w}×${spec.w} pixels attendus (reçu ${w}×${h})`, 'logo_invalid');
  if (buf.indexOf(Buffer.from('IEND')) < 0) throw new HttpError(422, `Image « ${key} » : PNG tronqué`, 'logo_invalid');
  return buf;
}

function current(): { version: string; images: Record<Key, Buffer> } | null {
  const rows = all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'brand_%'");
  const m = new Map(rows.map((r) => [r.key, r.value]));
  if (!KEYS.every((k) => m.has(setting(k))) || !m.has('brand_version')) return null;
  return { version: m.get('brand_version')!, images: Object.fromEntries(KEYS.map((k) => [k, Buffer.from(m.get(setting(k))!, 'base64')])) as Record<Key, Buffer> };
}

/** Public : l'écran de connexion a besoin de savoir s'il doit afficher un logo personnalisé. */
router.get('/', (_req, res) => {
  const c = current();
  res.json({ custom: !!c, version: c?.version ?? null });
});

router.put('/logo', requireSuperadmin, requireRecentReauth, (req, res) => {
  const b = parse(z.object({ any512: z.string().max(400_000), any192: z.string().max(130_000), maskable512: z.string().max(400_000) }), req.body);
  const bufs = Object.fromEntries(KEYS.map((k) => [k, checkPng(b[k], k)])) as Record<Key, Buffer>;
  const version = crypto.createHash('sha256').update(bufs.any512).update(bufs.any192).update(bufs.maskable512).digest('hex').slice(0, 12);
  tx(() => {
    for (const k of KEYS) run("INSERT INTO settings(key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at", setting(k), bufs[k].toString('base64'), req.user!.id, now());
    run("INSERT INTO settings(key, value, updated_by, updated_at) VALUES ('brand_version', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at", version, req.user!.id, now());
  });
  audit(req, 'brand.logo_changed', 'settings', 'brand', { version, bytes: KEYS.map((k) => bufs[k].length) }, 'warning');
  res.json({ custom: true, version });
});

router.delete('/logo', requireSuperadmin, requireRecentReauth, (req, res) => {
  run("DELETE FROM settings WHERE key LIKE 'brand_%'");
  audit(req, 'brand.logo_reset', 'settings', 'brand', {}, 'warning');
  res.json({ custom: false, version: null });
});

// ── Images servies à la racine : /icons/icon-192.png, icon-512.png, maskable-512.png, apple-touch-icon.png ──
const FILES: Record<string, Key> = { 'icon-192.png': 'any192', 'icon-512.png': 'any512', 'maskable-512.png': 'maskable512', 'apple-touch-icon.png': 'maskable512' };
brandAssets.get('/icons/:file', (req, res, next) => {
  const key = FILES[req.params.file];
  const c = key ? current() : null;
  if (!key || !c) return next();                       // pas de logo personnalisé : fichiers d'origine (express.static)
  const etag = `"${c.version}-${key}"`;
  res.setHeader('Cache-Control', 'no-cache');           // toujours revalidé : un nouveau logo apparaît aussitôt
  res.setHeader('ETag', etag);
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers['if-none-match'] === etag) return void res.status(304).end();
  res.send(c.images[key]);
});

