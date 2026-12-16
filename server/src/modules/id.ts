import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { config } from '../config.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, notFound, forbidden, text, HttpError } from '../lib/http.ts';
import { randomToken, sha256, shortCode } from '../lib/security.ts';
import { audit } from '../lib/audit.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';

export const router = Router();

const TOKEN_TTL_MIN = 5;

function ensureCard(userId: number) {
  const card = get<any>('SELECT * FROM student_cards WHERE user_id = ?', userId);
  if (card) return card;
  const u = get<any>('SELECT u.*, ay.ends_on, ay.id AS year_id FROM users u LEFT JOIN academic_years ay ON ay.id = u.academic_year_id WHERE u.id = ?', userId);
  if (!u?.year_id) return null;
  run('INSERT INTO student_cards(user_id, card_number, academic_year_id, expires_on) VALUES (?,?,?,?)', userId, `UC-${u.matricule ?? shortCode(8)}`, u.year_id, u.ends_on);
  return get<any>('SELECT * FROM student_cards WHERE user_id = ?', userId);
}

function effectiveStatus(card: any) {
  if (card.status === 'active' && card.expires_on < now().slice(0, 10)) return 'expired';
  return card.status;
}

/** Carte personnelle : un nouveau jeton imprévisible est émis à chaque affichage (seul son hash est conservé). */
router.get('/card', requirePerm('id.own'), async (req, res) => {
  const card = ensureCard(req.user!.id);
  if (!card) throw notFound('Carte (aucune inscription pour l’année en cours)');
  const status = effectiveStatus(card);
  const profile = get<any>(
    `SELECT u.first_name, u.last_name, u.matricule, u.avatar_file_id, p.name AS program, l.code AS level, ay.label AS academic_year
     FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     LEFT JOIN academic_years ay ON ay.id = u.academic_year_id WHERE u.id = ?`, req.user!.id,
  );
  let qrSvg: string | null = null;
  let tokenExpiresAt: string | null = null;
  if (status === 'active') {
    const token = randomToken(24);
    tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_MIN * 60_000).toISOString();
    run('UPDATE student_cards SET token_hash = ?, token_expires_at = ? WHERE id = ?', sha256(token), tokenExpiresAt, card.id);
    // derrière un proxy de confiance (tunnel, reverse proxy), le QR suit l'adresse réellement utilisée par l'étudiant ; sinon PUBLIC_URL
    const base = config.trustProxy > 0 ? `${req.protocol}://${req.host}` : config.publicUrl;
    qrSvg = await QRCode.toString(`${base}/verifier/${token}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0B1A2B', light: '#00000000' } });
  }
  res.json({ card: { ...card, status, token_hash: undefined }, profile, qrSvg, tokenExpiresAt, verifyHint: 'Le QR code ne contient qu’un jeton temporaire : aucune donnée personnelle n’y est inscrite.' });
});

router.post('/card/report-lost', requirePerm('id.own'), (req, res) => {
  const card = get<any>('SELECT * FROM student_cards WHERE user_id = ?', req.user!.id);
  if (!card) throw notFound('Carte');
  run("UPDATE student_cards SET status = 'lost', status_reason = 'Déclarée perdue par le titulaire', token_hash = NULL, token_expires_at = NULL WHERE id = ?", card.id);
  audit(req, 'id.reported_lost', 'student_card', card.id, null, 'warning');
  notify(usersWithPermission('id.manage'), { category: 'security', title: 'Carte étudiante déclarée perdue', body: card.card_number, link: '/admin/cartes', dedupeKey: `card-lost:${card.id}:${now().slice(0, 10)}` });
  res.json({ ok: true });
});

// Vérification publique (scan par un agent ou un tiers) : réponse minimale, jamais d'e-mail ni de date de naissance
const verifyLimiter = rateLimit({ windowMs: 60_000, limit: process.env.NODE_ENV === 'test' ? 1000 : 30, standardHeaders: 'draft-8', legacyHeaders: false });
router.get('/verify/:token', verifyLimiter, (req, res) => {
  const token = String(req.params.token);
  if (token.length < 20 || token.length > 64) throw new HttpError(400, 'Jeton invalide', 'invalid');
  const card = get<any>(
    `SELECT c.*, u.first_name, u.last_name, u.avatar_file_id, u.status AS user_status, p.code AS program, l.code AS level, ay.label AS academic_year
     FROM student_cards c JOIN users u ON u.id = c.user_id LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     JOIN academic_years ay ON ay.id = c.academic_year_id WHERE c.token_hash = ?`, sha256(token),
  );
  if (!card) {
    run('INSERT INTO card_verifications(card_id, result, ip) VALUES (NULL, ?, ?)', 'unknown', req.ip);
    return res.json({ valid: false, reason: 'QR code inconnu ou falsifié' });
  }
  const status = effectiveStatus(card);
  const expired = card.token_expires_at < now();
  const valid = status === 'active' && card.user_status === 'active' && !expired;
  run('INSERT INTO card_verifications(card_id, result, ip) VALUES (?,?,?)', card.id, valid ? 'valid' : expired ? 'token_expired' : status, req.ip);
  res.json({
    valid,
    reason: valid ? null : expired ? 'QR code expiré : demandez au titulaire de rafraîchir sa carte' : status === 'suspended' ? 'Carte suspendue' : status === 'lost' ? 'Carte déclarée perdue' : 'Carte expirée',
    holder: valid ? { name: `${card.first_name} ${card.last_name.charAt(0)}.`, program: card.program, level: card.level, academic_year: card.academic_year, photo: !!card.avatar_file_id } : null,
    checked_at: now(),
  });
});

// ── Administration des cartes ──
router.get('/cards', requirePerm('id.manage'), (req, res) => {
  const q = String(req.query.q ?? '');
  res.json(all(
    `SELECT c.id, c.card_number, c.status, c.status_reason, c.issued_at, c.expires_on, u.first_name, u.last_name, u.matricule, p.code AS program, l.code AS level,
       (SELECT COUNT(*) FROM card_verifications v WHERE v.card_id = c.id) AS verifications
     FROM student_cards c JOIN users u ON u.id = c.user_id LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     WHERE (? = '' OR u.last_name LIKE ? OR u.matricule LIKE ? OR c.card_number LIKE ?) ORDER BY u.last_name LIMIT 200`,
    q, `%${q}%`, `%${q}%`, `%${q}%`,
  ));
});

router.patch('/cards/:id', requirePerm('id.manage'), (req, res) => {
  const b = parse(z.object({ status: z.enum(['active', 'suspended', 'lost']), reason: text(3, 300) }), req.body);
  const card = get<any>('SELECT * FROM student_cards WHERE id = ?', Number(req.params.id));
  if (!card) throw notFound('Carte');
  run('UPDATE student_cards SET status = ?, status_reason = ?, token_hash = NULL, token_expires_at = NULL WHERE id = ?', b.status, b.reason, card.id);
  audit(req, 'id.status_changed', 'student_card', card.id, { from: card.status, to: b.status, reason: b.reason }, 'warning');
  notify([card.user_id], { category: 'security', title: b.status === 'active' ? 'Votre carte étudiante est réactivée' : 'Votre carte étudiante a été désactivée', body: b.reason, link: '/carte-etudiant', priority: 'high' });
  res.json({ ok: true });
});

router.post('/cards/:id/renew', requirePerm('id.manage'), (req, res) => {
  const card = get<any>('SELECT * FROM student_cards WHERE id = ?', Number(req.params.id));
  if (!card) throw notFound('Carte');
  const year = get<any>('SELECT * FROM academic_years WHERE is_current = 1');
  if (!year) throw forbidden('Aucune année académique courante');
  run("UPDATE student_cards SET status = 'active', status_reason = NULL, academic_year_id = ?, expires_on = ?, issued_at = ?, token_hash = NULL WHERE id = ?", year.id, year.ends_on, now(), card.id);
  audit(req, 'id.renewed', 'student_card', card.id, { year: year.label });
  notify([card.user_id], { category: 'security', title: 'Carte étudiante renouvelée', body: `Valable jusqu’au ${new Date(year.ends_on).toLocaleDateString('fr-FR')}`, link: '/carte-etudiant' });
  res.json({ ok: true });
});

export function canVerifyCards(u) {
  return can(u, 'id.manage');
}
