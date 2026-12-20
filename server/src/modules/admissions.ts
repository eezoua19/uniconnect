import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { HttpError, parse, notFound, text, optText, id as idSchema } from '../lib/http.ts';
import { requirePerm, requireRecentReauth } from '../lib/auth.ts';
import { audit } from '../lib/audit.ts';
import { spamGuard } from '../lib/antispam.ts';
import { notify, queueMail, usersWithPermission } from '../lib/notify.ts';

/**
 * Pré-inscription des futurs étudiants. Rien n'est inventé : la page n'ouvre que si l'administration l'a décidé,
 * aucune pièce jointe n'est demandée, et la durée de conservation n'est affichée que si l'administration en a fixé une.
 */
export const router = Router();   // monté sur /api/admissions

const isTest = process.env.NODE_ENV === 'test';
const limit = (windowMs: number, max: number) => rateLimit({
  windowMs, limit: isTest ? 100000 : max, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Trop de tentatives. Réessayez plus tard.' } },
});
const applyLimiter = limit(60 * 60_000, 20);     // un réseau d'établissement ou un cybercafé partage une seule adresse IP
const lookupLimiter = limit(15 * 60_000, 40);   // le code (≈ 39 bits) + l'e-mail rendent toute devinette impraticable à ce rythme

const setting = (k: string, d = '') => get<{ value: string }>('SELECT value FROM settings WHERE key = ?', k)?.value ?? d;
const putSetting = (k: string, v: string, by: number) =>
  run('INSERT INTO settings(key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at', k, v, by, now());
const isOpen = () => setting('admissions.open', '0') === '1';
const retentionDays = () => Math.max(0, Number(setting('admissions.retention_days', '0')) || 0);

export const STATUSES = { received: 'Reçue', in_review: 'En cours d’examen', accepted: 'Acceptée', rejected: 'Refusée' } as const;
type Status = keyof typeof STATUSES;

// Code de dossier : 8 caractères sans lettres ambiguës (0/O, 1/I) ≈ 39 bits, non devinable ; le suivi exige aussi l'adresse e-mail.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(): string {
  for (let i = 0; i < 10; i++) {
    const c = 'PRE-' + Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    if (!get('SELECT 1 FROM preregistrations WHERE code = ?', c)) return c;
  }
  throw new HttpError(500, 'Génération du code impossible, réessayez', 'error');
}

// ── Public : informations nécessaires au formulaire ──
router.get('/info', (_req, res) => {
  const days = retentionDays();
  res.json({
    open: isOpen(),
    retention_days: days || null,
    programs: all('SELECT id, code, name FROM programs ORDER BY name'),
    levels: all('SELECT id, code, name FROM levels ORDER BY ord'),
  });
});

const applySchema = z.object({
  first_name: text(1, 80),
  last_name: text(1, 80),
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide').max(160),
  phone: optText(30),
  program_id: z.coerce.number().int().positive(),
  level_id: z.coerce.number().int().positive(),
  message: optText(1000),
  consent: z.literal(true, { error: 'Vous devez accepter le traitement de votre demande' }),
});

const FAKE = { code: 'PRE-????????' };
router.post('/apply', applyLimiter, spamGuard((res) => res.status(201).json(FAKE), { timing: true }), (req, res) => {
  if (!isOpen()) throw new HttpError(403, 'Les pré-inscriptions ne sont pas ouvertes pour le moment.', 'admissions_closed');
  const b = parse(applySchema, req.body);
  if (!get('SELECT 1 FROM programs WHERE id = ?', b.program_id) || !get('SELECT 1 FROM levels WHERE id = ?', b.level_id)) {
    throw new HttpError(422, 'Filière ou niveau inconnu', 'validation', { program_id: 'Filière ou niveau inconnu' });
  }
  const open = get<{ n: number }>("SELECT COUNT(*) AS n FROM preregistrations WHERE email = ? AND status IN ('received','in_review')", b.email)!.n;
  if (open >= 3) throw new HttpError(409, 'Plusieurs demandes sont déjà en cours avec cette adresse. Suivez-les avec votre code de dossier.', 'conflict');
  const code = newCode();
  const r = run(
    `INSERT INTO preregistrations(code, first_name, last_name, email, phone, program_id, level_id, message, consent_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    code, b.first_name, b.last_name, b.email, b.phone ?? null, b.program_id, b.level_id, b.message ?? null, now(),
  );
  audit(req, 'admissions.apply', 'preregistration', r.id);
  queueMail(b.email, `Votre demande de pré-inscription (${code})`,
    `Bonjour ${b.first_name},\n\nVotre demande de pré-inscription a bien été reçue.\nVotre code de dossier : ${code}\n\nGardez-le : il vous permet, avec cette adresse e-mail, de suivre l'état de votre demande.\n`);
  const staff = usersWithPermission('admissions.manage');
  notify(staff, { category: 'support', title: 'Nouvelle pré-inscription', body: `${b.first_name} ${b.last_name}`, link: '/admin/pre-inscriptions', dedupeKey: `prereg:${r.id}` });
  res.status(201).json({ code });
});

// ── Public : suivi (code + e-mail ; même réponse si l'un des deux est faux) ──
const lookupSchema = z.object({ code: z.string().trim().toUpperCase().max(20), email: z.string().trim().toLowerCase().max(160) });
router.post('/status', lookupLimiter, (req, res) => {
  const b = parse(lookupSchema, req.body);
  const p = get<any>('SELECT status, public_note, created_at, updated_at, first_name FROM preregistrations WHERE code = ? AND email = ?', b.code, b.email);
  if (!p) throw new HttpError(404, 'Aucun dossier ne correspond à ce code et à cette adresse.', 'not_found');
  res.json({ status: p.status, status_label: STATUSES[p.status as Status], public_note: p.public_note, first_name: p.first_name, created_at: p.created_at, updated_at: p.updated_at });
});

// ── Administration ──
const manage = requirePerm('admissions.manage');

router.get('/config', manage, (_req, res) => {
  res.json({ open: isOpen(), retention_days: retentionDays() });
});

const configSchema = z.object({ open: z.boolean(), retention_days: z.coerce.number().int().min(0).max(3650) });
router.put('/config', manage, requireRecentReauth, (req, res) => {
  const b = parse(configSchema, req.body);
  putSetting('admissions.open', b.open ? '1' : '0', req.user!.id);
  putSetting('admissions.retention_days', String(b.retention_days), req.user!.id);
  audit(req, 'admissions.config_changed', 'settings', null, { open: b.open, retention_days: b.retention_days });
  res.json({ open: isOpen(), retention_days: retentionDays() });
});

router.get('/', manage, (req, res) => {
  const status = typeof req.query.status === 'string' && req.query.status in STATUSES ? req.query.status : null;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const rows = all<any>(
    `SELECT p.id, p.code, p.first_name, p.last_name, p.email, p.phone, p.message, p.status, p.public_note, p.staff_note, p.created_at, p.updated_at, p.decided_at,
            pr.name AS program_name, lv.name AS level_name
     FROM preregistrations p LEFT JOIN programs pr ON pr.id = p.program_id LEFT JOIN levels lv ON lv.id = p.level_id
     WHERE (? IS NULL OR p.status = ?) AND (? = '' OR p.last_name LIKE ? ESCAPE '\\' OR p.first_name LIKE ? ESCAPE '\\' OR p.email LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\')
     ORDER BY p.created_at DESC LIMIT 300`,
    status, status, q, like, like, like, like,
  );
  const counts = Object.fromEntries(Object.keys(STATUSES).map((s) => [s, 0]));
  for (const c of all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM preregistrations GROUP BY status')) counts[c.status] = c.n;
  audit(req, 'admissions.list', 'preregistration', null, { q: q ? true : false, status });
  res.json({ items: rows, counts });
});

const decideSchema = z.object({
  status: z.enum(['received', 'in_review', 'accepted', 'rejected']),
  public_note: optText(1000),
  staff_note: optText(2000),
});
router.patch('/:id', manage, (req, res) => {
  const pid = parse(idSchema, req.params.id);
  const b = parse(decideSchema, req.body);
  const p = get<any>('SELECT * FROM preregistrations WHERE id = ?', pid);
  if (!p) throw notFound('Dossier');
  const decided = b.status === 'accepted' || b.status === 'rejected';
  run('UPDATE preregistrations SET status = ?, public_note = ?, staff_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?',
    b.status, b.public_note ?? null, b.staff_note ?? null, decided ? req.user!.id : null, decided ? now() : null, now(), pid);
  audit(req, 'admissions.update', 'preregistration', pid, { from: p.status, to: b.status });
  if (b.status !== p.status) {
    queueMail(p.email, `Votre dossier de pré-inscription ${p.code} : ${STATUSES[b.status]}`,
      `Bonjour ${p.first_name},\n\nL'état de votre dossier ${p.code} est maintenant : ${STATUSES[b.status]}.\n${b.public_note ? `\n${b.public_note}\n` : ''}\nVous pouvez le suivre à tout moment avec votre code de dossier et cette adresse e-mail.\n`);
  }
  res.json({ ok: true });
});

router.delete('/:id', manage, requireRecentReauth, (req, res) => {
  const pid = parse(idSchema, req.params.id);
  const p = get<any>('SELECT code FROM preregistrations WHERE id = ?', pid);
  if (!p) throw notFound('Dossier');
  run('DELETE FROM preregistrations WHERE id = ?', pid);
  audit(req, 'admissions.delete', 'preregistration', pid, { code: p.code }, 'warning');
  res.json({ ok: true });
});

/** Suppression automatique des dossiers traités, seulement si l'administration a fixé une durée (0 = jamais). */
export function purgeOldPreregistrations(nowMs = Date.now()): number {
  const days = retentionDays();
  if (!days) return 0;
  const cutoff = new Date(nowMs - days * 86400_000).toISOString();
  return run("DELETE FROM preregistrations WHERE status IN ('accepted','rejected') AND decided_at IS NOT NULL AND decided_at < ?", cutoff).changes ?? 0;
}
