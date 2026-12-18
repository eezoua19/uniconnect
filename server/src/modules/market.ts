// Marketplace : les étudiants proposent des articles ou des services.
// Publier demande un compte vendeur activé : l'étudiant paie les frais par mobile money sur le numéro de l'établissement,
// saisit la référence de la transaction, et un administrateur vérifie la réception avant d'activer.
// L'application n'encaisse et ne simule aucun paiement. La vente elle-même se règle entre étudiants.
import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now, tx } from '../db.ts';
import { requirePerm, requireRecentReauth, can, type AuthUser } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, conflict, text, optId, like, HttpError } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';
import { audit } from '../lib/audit.ts';
import { openDirectConversation, blockedBetween } from './chat.ts';

export const router = Router();

export const OPERATORS = ['orange', 'mtn', 'moov', 'wave'] as const;
export const MARKET_CATEGORIES = ['Livres et cours', 'Électronique', 'Vêtements', 'Alimentation', 'Beauté', 'Informatique', 'Cours particuliers', 'Autres services', 'Divers'];
const MAX_ACTIVE = 20;

/** Consignes par défaut affichées aux étudiants tant que l'administration n'a pas écrit les siennes. */
export const DEFAULT_INSTRUCTIONS = [
  'Envoyez le montant exact, sans frais de retrait à votre charge, depuis votre propre compte mobile money.',
  'Gardez le SMS de confirmation : la référence de la transaction y figure.',
  'Ne communiquez jamais votre code secret mobile money, à personne, y compris à l’administration.',
  'L’activation est faite à la main, en général sous 24 heures ouvrées. En cas de problème, contactez l’administration par la messagerie.',
].join('\n');

const setting = (key: string, fallback = '') => get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? fallback;

export type Plan = { id: string; label: string; fee: number; days: number };

/** Forfaits d'abonnement (au plus 4). Sans forfait enregistré, l'ancien réglage « frais + durée » devient un forfait unique. */
function plans(): Plan[] {
  const raw = setting('market.plans');
  if (raw) { try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; } }
  const fee = Number(setting('market.fee', '0')) || 0;
  return fee > 0 ? [{ id: 'p1', label: 'Abonnement', fee, days: Number(setting('market.duration_days', '30')) || 0 }] : [];
}

function config() {
  const numbers = Object.fromEntries(OPERATORS.map((o) => [o, setting(`market.number.${o}`)])) as Record<(typeof OPERATORS)[number], string>;
  const links = Object.fromEntries(OPERATORS.map((o) => [o, setting(`market.link.${o}`)])) as Record<(typeof OPERATORS)[number], string>;
  const list = plans();
  const operators = OPERATORS.filter((o) => numbers[o] || links[o]);
  return {
    plans: list, fee: list[0]?.fee ?? 0, duration_days: list[0]?.days ?? 0,   // fee / duration_days : premier forfait, pour compatibilité
    payee: setting('market.payee'), numbers, links, operators,
    instructions: setting('market.instructions') || DEFAULT_INSTRUCTIONS,
    default_instructions: DEFAULT_INSTRUCTIONS,
    configured: list.length > 0 && operators.length > 0,
  };
}

/** Condition SQL : le vendeur `col` a une activation en cours (paramètre : date actuelle). */
const activeSql = (col: string) => `EXISTS (SELECT 1 FROM market_payments p WHERE p.user_id = ${col} AND p.status = 'approved' AND (p.expires_at IS NULL OR p.expires_at > ?))`;
export const isActiveSeller = (userId: number) => !!get(`SELECT 1 WHERE ${activeSql('?')}`, userId, now());

function sellerState(userId: number) {
  const active = get<any>(`SELECT expires_at FROM market_payments WHERE user_id = ? AND status = 'approved' AND (expires_at IS NULL OR expires_at > ?) ORDER BY expires_at IS NULL DESC, expires_at DESC LIMIT 1`, userId, now());
  const last = get<any>('SELECT status, note FROM market_payments WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId);
  const pending = !!get("SELECT 1 FROM market_payments WHERE user_id = ? AND status = 'pending'", userId);
  if (active) return { status: 'active', expires_at: active.expires_at, pending, note: null };
  const status = !last ? 'none' : last.status === 'approved' ? 'expired' : last.status;
  return { status, expires_at: null, pending, note: last?.note ?? null };
}

const isStudent = (u: AuthUser) => u.roles.includes('student');

router.get('/config', requirePerm('market.use'), (req, res) => {
  const u = req.user!;
  const meta = can(u, 'market.manage')
    ? get<any>("SELECT s.updated_at, TRIM(COALESCE(x.first_name, '') || ' ' || COALESCE(x.last_name, '')) AS updated_by_name FROM settings s LEFT JOIN users x ON x.id = s.updated_by WHERE s.key LIKE 'market.%' ORDER BY s.updated_at DESC LIMIT 1")
    : null;
  res.json({ ...config(), categories: MARKET_CATEGORIES, can_sell: isStudent(u), me: sellerState(u.id), can_configure: can(u, 'market.manage'), last_change: meta });
});

// ── Réglages : frais, durée, numéros et consignes. L'administration les gère ; mot de passe reconfirmé, tout est journalisé ──
// Plan de numérotation ivoirien (10 chiffres) : Moov 01-03, MTN 04-06, Orange 07-09. Wave fonctionne avec n'importe quel numéro mobile.
const PREFIX: Record<(typeof OPERATORS)[number], RegExp> = { orange: /^0[789]/, mtn: /^0[456]/, moov: /^0[123]/, wave: /^0[1-9]/ };
const cleanPhone = (v: string) => v.replace(/[\s.-]/g, '').replace(/^(\+225|00225)/, '');
const phone = z.string().trim().transform(cleanPhone).refine((v) => /^0[1-9]\d{8}$/.test(v), 'Numéro ivoirien à 10 chiffres attendu (ex. 07 00 00 00 00)');
const optNumber = z.string().trim().transform(cleanPhone);
const mask = (n: string) => (n ? `••••••${n.slice(-2)}` : '');

// Lien de paiement d'un opérateur (ex. lien marchand Wave). « {montant} » sera remplacé par le prix du forfait choisi.
const optLink = z.string().trim().max(300).superRefine((v, ctx) => {
  if (!v) return;
  let u: URL;
  try { u = new URL(v.replaceAll('{montant}', '1000')); } catch { ctx.addIssue({ code: 'custom', message: 'Lien invalide : adresse complète attendue (https://…)' }); return; }
  if (u.protocol !== 'https:') ctx.addIssue({ code: 'custom', message: 'Le lien de paiement doit commencer par https://' });
  else if (u.username || u.password) ctx.addIssue({ code: 'custom', message: 'Lien refusé : il ne doit contenir ni identifiant ni mot de passe' });
  else if (!u.hostname.includes('.') || /^[\d.]+$/.test(u.hostname) || u.hostname === 'localhost') ctx.addIssue({ code: 'custom', message: 'Lien refusé : utilisez l’adresse officielle du service de paiement' });
});
const planSchema = z.object({
  label: z.string().trim().min(1, 'Donnez un nom au forfait').max(30),
  fee: z.coerce.number().int().min(100, 'Prix minimum : 100 FCFA').max(1_000_000),
  days: z.coerce.number().int().min(0).max(3650),
});

router.put('/config', requirePerm('market.manage'), requireRecentReauth, (req, res) => {
  const b = parse(z.object({
    plans: z.array(planSchema).max(4, 'Quatre forfaits au plus').optional(),
    fee: z.coerce.number().int().min(0).max(1_000_000).optional(),             // ancien format : un seul forfait
    duration_days: z.coerce.number().int().min(0).max(3650).optional(),
    payee: z.string().trim().max(80),
    instructions: z.string().trim().max(800).optional().default(''),
    numbers: z.object({ orange: optNumber, mtn: optNumber, moov: optNumber, wave: optNumber }),
    links: z.object({ orange: optLink, mtn: optLink, moov: optLink, wave: optLink }).optional().default({ orange: '', mtn: '', moov: '', wave: '' }),
  }).superRefine((v, ctx) => {
    for (const o of OPERATORS) {
      const n = v.numbers[o];
      if (n && !/^0[1-9]\d{8}$/.test(n)) ctx.addIssue({ code: 'custom', path: ['numbers', o], message: 'Numéro à 10 chiffres attendu (ex. 07 00 00 00 00)' });
      else if (n && !PREFIX[o].test(n)) ctx.addIssue({ code: 'custom', path: ['numbers', o], message: `Ce numéro ne correspond pas à ${o === 'mtn' ? 'MTN' : o[0].toUpperCase() + o.slice(1)} (préfixes ivoiriens)` });
    }
    const list = v.plans ?? ((v.fee ?? 0) > 0 ? [{ label: 'Abonnement', fee: v.fee!, days: v.duration_days ?? 30 }] : []);
    if (v.plans === undefined && v.fee === undefined) ctx.addIssue({ code: 'custom', path: ['plans'], message: 'Indiquez les forfaits (liste vide pour désactiver l’abonnement)' });
    if (list.length > 0 && !OPERATORS.some((o) => v.numbers[o] || v.links[o])) ctx.addIssue({ code: 'custom', path: ['numbers', 'orange'], message: 'Renseignez au moins un numéro ou un lien de paiement' });
    if (list.length > 0 && !v.payee) ctx.addIssue({ code: 'custom', path: ['payee'], message: 'Indiquez le nom du bénéficiaire : les étudiants le voient dans leur application mobile money' });
    if (new Set(list.map((p) => p.label.toLowerCase())).size !== list.length) ctx.addIssue({ code: 'custom', path: ['plans'], message: 'Deux forfaits ne peuvent pas porter le même nom' });
  }), req.body);
  const newPlans: Plan[] = (b.plans ?? ((b.fee ?? 0) > 0 ? [{ label: 'Abonnement', fee: b.fee!, days: b.duration_days ?? 30 }] : [])).map((p, i) => ({ id: `p${i + 1}`, label: p.label, fee: p.fee, days: p.days }));
  const before = config();
  const values: Record<string, string> = { 'market.plans': JSON.stringify(newPlans), 'market.fee': String(newPlans[0]?.fee ?? 0), 'market.duration_days': String(newPlans[0]?.days ?? 0), 'market.payee': b.payee, 'market.instructions': b.instructions };
  for (const o of OPERATORS) { values[`market.number.${o}`] = b.numbers[o]; values[`market.link.${o}`] = b.links[o]; }
  tx(() => {
    for (const [key, value] of Object.entries(values)) run('INSERT INTO settings(key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at', key, value, req.user!.id, now());
  });
  // Traçabilité : ce que les étudiants paient et où va l'argent. Numéros masqués dans le journal ; les autres responsables sont prévenus.
  const host = (l: string) => { try { return new URL(l.replaceAll('{montant}', '1')).hostname; } catch { return ''; } };
  const changed = [
    JSON.stringify(newPlans) !== JSON.stringify(before.plans) && 'forfaits', b.payee !== before.payee && 'bénéficiaire',
    ...OPERATORS.filter((o) => b.numbers[o] !== before.numbers[o]).map((o) => `numéro ${o}`),
    ...OPERATORS.filter((o) => b.links[o] !== before.links[o]).map((o) => `lien ${o}`),
    b.instructions && b.instructions !== before.instructions && 'consignes',
  ].filter(Boolean) as string[];
  if (changed.length) {
    audit(req, 'market.config_changed', 'settings', null, {
      changed, plans: newPlans.map((p) => `${p.label} : ${p.fee} FCFA / ${p.days} j`),
      numbers: Object.fromEntries(OPERATORS.filter((o) => b.numbers[o] !== before.numbers[o]).map((o) => [o, { from: mask(before.numbers[o]), to: mask(b.numbers[o]) }])),
      links: Object.fromEntries(OPERATORS.filter((o) => b.links[o] !== before.links[o]).map((o) => [o, { from: host(before.links[o]), to: host(b.links[o]) }])),
    }, 'warning');
    notify(usersWithPermission('market.manage').filter((id) => id !== req.user!.id), {
      category: 'security', title: 'Réglages de paiement de la Marketplace modifiés',
      body: `${req.user!.first_name} ${req.user!.last_name} a modifié : ${changed.join(', ')}.`, link: '/marketplace/admin', dedupeKey: `market-config:${Date.now()}`,
    });
  }
  res.json(config());
});

// ── Paiements et activation des vendeurs ──
router.post('/payments', requirePerm('market.use'), (req, res) => {
  const u = req.user!;
  if (!isStudent(u)) throw forbidden('Seuls les étudiants peuvent devenir vendeurs');
  const c = config();
  if (!c.configured) throw new HttpError(409, 'Le paiement n’est pas encore configuré par l’administration.', 'not_configured');
  const b = parse(z.object({
    operator: z.enum(OPERATORS), phone, plan: z.string().max(10).optional(),
    fee: z.coerce.number().int().min(1, 'Rechargez la page : le prix n’est pas indiqué'),   // le prix que l'étudiant a vu et payé
    reference: z.string().trim().toUpperCase().min(5).max(40).regex(/^[A-Z0-9._-]+$/, 'Référence : lettres, chiffres, points et tirets'),
  }), req.body);
  if (!c.operators.includes(b.operator)) throw badRequest('Ce moyen de paiement n’est pas proposé');
  const plan = b.plan ? c.plans.find((p) => p.id === b.plan) : c.plans.length === 1 ? c.plans[0] : undefined;
  if (!plan) throw badRequest('Choisissez un forfait');
  if (b.fee !== plan.fee) throw new HttpError(409, `Les tarifs ont changé (${plan.label} : ${plan.fee} FCFA). Rechargez la page avant de payer, et si vous avez déjà payé l’ancien montant, contactez l’administration.`, 'plan_changed');
  if (get("SELECT 1 FROM market_payments WHERE user_id = ? AND status = 'pending'", u.id)) throw conflict('Un paiement est déjà en cours de vérification');
  if (get("SELECT 1 FROM market_payments WHERE operator = ? AND reference = ? AND status != 'rejected'", b.operator, b.reference)) throw conflict('Cette référence a déjà été utilisée');
  const r = run('INSERT INTO market_payments(user_id, operator, phone, reference, amount, duration_days) VALUES (?,?,?,?,?,?)', u.id, b.operator, b.phone, b.reference, plan.fee, plan.days);
  audit(req, 'market.payment_declared', 'market_payment', r.id, { operator: b.operator, amount: plan.fee, plan: plan.label });
  notify(usersWithPermission('market.manage'), { category: 'community', title: 'Paiement vendeur à vérifier', body: `${u.first_name} ${u.last_name} — ${plan.fee} FCFA, ${plan.label} (${b.operator})`, link: '/marketplace/admin', dedupeKey: `market-pay:${r.id}` });
  res.status(201).json({ id: r.id });
});

router.get('/payments', requirePerm('market.manage'), (req, res) => {
  const status = String(req.query.status ?? 'pending');
  res.json(all(
    `SELECT p.*, u.first_name, u.last_name, u.email, u.matricule FROM market_payments p JOIN users u ON u.id = p.user_id
     WHERE (? = 'all' OR p.status = ?) ORDER BY p.status = 'pending' DESC, p.id DESC LIMIT 200`, status, status,
  ));
});

router.post('/payments/:id/decide', requirePerm('market.manage'), (req, res) => {
  const b = parse(z.object({ action: z.enum(['approve', 'reject', 'revoke']), note: z.string().trim().max(300).optional().default('') }), req.body);
  const p = get<any>('SELECT * FROM market_payments WHERE id = ?', Number(req.params.id));
  if (!p) throw notFound('Paiement');
  if (p.user_id === req.user!.id) throw forbidden('Vous ne pouvez pas valider votre propre paiement');
  if (b.action === 'revoke' ? p.status !== 'approved' : p.status !== 'pending') throw conflict('Ce paiement a déjà été traité');
  if (b.action !== 'approve' && !b.note) throw badRequest('Indiquez le motif');
  const status = b.action === 'approve' ? 'approved' : b.action === 'reject' ? 'rejected' : 'revoked';
  let expires: string | null = null;
  if (b.action === 'approve' && p.duration_days > 0) {
    // Un renouvellement anticipé s'ajoute à la période en cours
    const cur = get<any>("SELECT MAX(expires_at) AS e FROM market_payments WHERE user_id = ? AND status = 'approved'", p.user_id)?.e;
    const from = cur && Date.parse(cur) > Date.now() ? Date.parse(cur) : Date.now();
    expires = new Date(from + p.duration_days * 86400_000).toISOString();
  }
  run('UPDATE market_payments SET status = ?, note = ?, decided_by = ?, decided_at = ?, expires_at = ? WHERE id = ?', status, b.note || null, req.user!.id, now(), expires, p.id);
  // Désactiver un vendeur : toutes ses activations en cours tombent, pas seulement la ligne cliquée (renouvellements cumulés)
  if (b.action === 'revoke') run("UPDATE market_payments SET status = 'revoked', note = COALESCE(note, ?), decided_by = ?, decided_at = ? WHERE user_id = ? AND status = 'approved' AND (expires_at IS NULL OR expires_at > ?)", b.note, req.user!.id, now(), p.user_id, now());
  audit(req, `market.payment_${status}`, 'market_payment', p.id, { user: p.user_id, note: b.note }, status === 'approved' ? 'info' : 'warning');
  const title = status === 'approved' ? 'Votre compte vendeur est activé' : status === 'rejected' ? 'Paiement non validé' : 'Compte vendeur désactivé';
  notify([p.user_id], { category: 'community', title, body: b.note || undefined, link: '/marketplace/vendre', dedupeKey: `market-decision:${p.id}:${status}` });
  res.json({ ok: true, status, expires_at: expires });
});

// ── Annonces ──
const COLS = `l.id, l.seller_id, l.kind, l.title, l.description, l.category, l.price, l.photo_file_id, l.status, l.created_at,
  u.first_name, u.last_name, u.avatar_file_id`;

/** Visible des autres : annonce en ligne d'un vendeur actif, sans blocage entre les deux personnes. Le vendeur et la modération voient toujours. */
function canSee(u: AuthUser, l: { seller_id: number; status: string }) {
  if (l.seller_id === u.id || can(u, 'market.manage')) return true;
  return l.status === 'active' && isActiveSeller(l.seller_id) && !blockedBetween(u.id, l.seller_id);
}
function load(u: AuthUser, id: number) {
  const l = get<any>(`SELECT ${COLS} FROM market_listings l JOIN users u ON u.id = l.seller_id WHERE l.id = ?`, id);
  if (!l || !canSee(u, l)) throw notFound('Annonce');
  return l;
}

registerFileScope('market', (user, id) => {
  const l = get<any>('SELECT seller_id, status FROM market_listings WHERE id = ?', id);
  return !!l && canSee(user, l);
});

router.get('/listings', requirePerm('market.use'), (req, res) => {
  const u = req.user!;
  const q = String(req.query.q ?? '').trim();
  const kind = String(req.query.kind ?? '');
  const category = String(req.query.category ?? '');
  const mine = req.query.mine === '1' ? 1 : 0;
  res.json(all(
    `SELECT ${COLS} FROM market_listings l JOIN users u ON u.id = l.seller_id
     WHERE (CASE WHEN ? = 1 THEN l.seller_id = ? AND l.status != 'archived'
                 ELSE l.status = 'active' AND u.status = 'active' AND ${activeSql('l.seller_id')}
                      AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = l.seller_id AND b.blocked_id = ?) OR (b.blocker_id = ? AND b.blocked_id = l.seller_id)) END)
       AND (? = '' OR l.title LIKE ? ESCAPE '\\' OR l.description LIKE ? ESCAPE '\\')
       AND (? = '' OR l.kind = ?) AND (? = '' OR l.category = ?)
     ORDER BY l.id DESC LIMIT 100`,
    mine, u.id, now(), u.id, u.id, q, like(q), like(q), kind, kind, category, category,
  ));
});

/** Profil Marketplace d'un vendeur : son nom, sa filière et ses annonces. Jamais d'e-mail, de téléphone ni de matricule. */
router.get('/sellers/:id', requirePerm('market.use'), (req, res) => {
  const viewer = req.user!;
  const id = Number(req.params.id);
  const s = get<any>(
    `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, p.code AS program_code, l.code AS level_code
     FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id WHERE u.id = ? AND u.status = 'active'`, id);
  if (!s) throw notFound('Vendeur');
  const mine = id === viewer.id, active = isActiveSeller(id), moderator = can(viewer, 'market.manage');
  if (!mine && !moderator && (!active || blockedBetween(viewer.id, id))) throw notFound('Vendeur');
  const listings = all(
    `SELECT ${COLS} FROM market_listings l JOIN users u ON u.id = l.seller_id
     WHERE l.seller_id = ? AND (CASE WHEN ? THEN l.status IN ('active','sold','removed') ELSE l.status IN ('active','sold') END)
     ORDER BY l.status = 'active' DESC, l.id DESC LIMIT 100`, id, mine || moderator ? 1 : 0);
  const since = get<any>("SELECT MIN(decided_at) AS d FROM market_payments WHERE user_id = ? AND status = 'approved'", id)?.d ?? null;
  res.json({ ...s, mine, active, member_since: since, listings });
});

router.get('/listings/:id', requirePerm('market.use'), (req, res) => {
  const l = load(req.user!, Number(req.params.id));
  res.json({ ...l, mine: l.seller_id === req.user!.id, can_moderate: can(req.user!, 'market.manage') });
});

const listingSchema = z.object({
  kind: z.enum(['product', 'service']),
  title: text(3, 100),
  description: text(10, 2000),
  category: z.enum(MARKET_CATEGORIES as [string, ...string[]]),
  price: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(0).max(100_000_000).nullable()),
  photo_file_id: optId,
});

function requireSeller(u: AuthUser) {
  if (!isStudent(u) || !isActiveSeller(u.id)) throw new HttpError(403, 'Activez votre compte vendeur pour publier une annonce.', 'seller_inactive');
}
function attachPhoto(u: AuthUser, fileId: number, listingId: number) {
  const f = get<any>('SELECT mime FROM files WHERE id = ?', fileId);
  if (!f?.mime?.startsWith('image/')) throw badRequest('Seules les images sont acceptées');
  run('UPDATE market_listings SET photo_file_id = ? WHERE id = ?', claimFile(fileId, u, 'market', listingId), listingId);
}

router.post('/listings', requirePerm('market.use'), (req, res) => {
  const u = req.user!;
  requireSeller(u);
  const b = parse(listingSchema, req.body);
  if (get<{ n: number }>("SELECT COUNT(*) AS n FROM market_listings WHERE seller_id = ? AND status = 'active'", u.id)!.n >= MAX_ACTIVE)
    throw new HttpError(429, `Vous avez déjà ${MAX_ACTIVE} annonces en ligne.`, 'quota');
  const id = tx(() => {
    const r = run('INSERT INTO market_listings(seller_id, kind, title, description, category, price) VALUES (?,?,?,?,?,?)', u.id, b.kind, b.title, b.description, b.category, b.price);
    if (b.photo_file_id) attachPhoto(u, b.photo_file_id, r.id);
    return r.id;
  });
  audit(req, 'market.listing_created', 'market_listing', id, { kind: b.kind });
  res.status(201).json({ id });
});

router.patch('/listings/:id', requirePerm('market.use'), (req, res) => {
  const u = req.user!;
  const l = load(u, Number(req.params.id));
  if (l.seller_id !== u.id) throw forbidden('Vous ne pouvez modifier que vos propres annonces');
  if (l.status === 'removed') throw forbidden('Cette annonce a été retirée par la modération');
  requireSeller(u);
  const b = parse(listingSchema.partial(), req.body);
  tx(() => {
    const fields = Object.entries(b).filter(([k, v]) => v !== undefined && k !== 'photo_file_id' && k in (req.body ?? {}));
    if (fields.length) run(`UPDATE market_listings SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...fields.map(([, v]) => v), now(), l.id);
    if (b.photo_file_id && b.photo_file_id !== l.photo_file_id) attachPhoto(u, b.photo_file_id, l.id);
  });
  res.json({ ok: true });
});

router.post('/listings/:id/status', requirePerm('market.use'), (req, res) => {
  const u = req.user!;
  const l = load(u, Number(req.params.id));
  if (l.seller_id !== u.id) throw forbidden('Vous ne pouvez modifier que vos propres annonces');
  if (l.status === 'removed') throw forbidden('Cette annonce a été retirée par la modération');
  const { status } = parse(z.object({ status: z.enum(['active', 'sold', 'archived']) }), req.body);
  if (status === 'active') requireSeller(u);
  run('UPDATE market_listings SET status = ?, updated_at = ? WHERE id = ?', status, now(), l.id);
  res.json({ ok: true });
});

router.post('/listings/:id/remove', requirePerm('market.manage'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 300) }), req.body);
  const l = load(req.user!, Number(req.params.id));
  run("UPDATE market_listings SET status = 'removed', updated_at = ? WHERE id = ?", now(), l.id);
  run("UPDATE reports SET status = 'resolved', handled_by = ?, handled_at = ? WHERE entity = 'market_listing' AND entity_id = ? AND status = 'open'", req.user!.id, now(), l.id);
  audit(req, 'market.listing_removed', 'market_listing', l.id, { reason }, 'warning');
  notify([l.seller_id], { category: 'community', title: `Annonce retirée : ${l.title}`, body: reason, link: '/marketplace/vendre', dedupeKey: `market-removed:${l.id}` });
  res.json({ ok: true });
});

router.post('/listings/:id/contact', requirePerm('market.use'), (req, res) => {
  const l = load(req.user!, Number(req.params.id));
  if (l.seller_id === req.user!.id) throw badRequest('C’est votre annonce');
  res.json({ conversation_id: openDirectConversation(req.user!.id, l.seller_id, { entity: 'market_listing', id: l.id }) });
});

router.post('/listings/:id/report', requirePerm('market.use'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 500) }), req.body);
  const l = load(req.user!, Number(req.params.id));
  if (l.seller_id === req.user!.id) throw forbidden();
  const r = run("INSERT OR IGNORE INTO reports(reporter_id, entity, entity_id, reason) VALUES (?, 'market_listing', ?, ?)", req.user!.id, l.id, reason);
  if (r.changes) {
    audit(req, 'market.reported', 'market_listing', l.id, null, 'warning');
    notify(usersWithPermission('market.manage'), { category: 'security', title: 'Annonce signalée', link: `/marketplace/${l.id}`, dedupeKey: `report:market:${l.id}` });
  }
  res.json({ ok: true });
});
