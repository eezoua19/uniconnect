import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, httpUrl, notFound, badRequest, text, optText, optId, isoDate, like, pageParams } from '../lib/http.ts';
import { parseCsv, norm } from '../lib/csv.ts';
import { OPPORTUNITY_SOURCES, sourceNameFor, withProvenance } from '../lib/opportunitySources.ts';
import { syncExternalOffers, lastSync, isSyncRunning, syncedCount, AEJ_URL } from '../lib/opportunitySync.ts';
import { config } from '../config.ts';
import { audit } from '../lib/audit.ts';
import { publish } from '../lib/bus.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';

export const router = Router();
const KINDS = ['stage', 'bourse', 'concours', 'formation', 'emploi'] as const;

router.get('/', requirePerm('opportunities.read'), (req, res) => {
  const u = req.user!;
  const { limit, offset } = pageParams(req.query, 50);
  const q = String(req.query.q ?? '');
  const kind = String(req.query.kind ?? '');
  const mine = req.query.mine === '1';
  const manage = req.query.status && can(u, 'opportunities.approve') ? String(req.query.status) : null;
  const rows = all(
    `SELECT o.*, p.code AS target_program, sub.first_name || ' ' || sub.last_name AS submitter_name,
       EXISTS(SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.entity = 'opportunity' AND f.entity_id = o.id) AS favorite
     FROM opportunities o LEFT JOIN programs p ON p.id = o.target_program_id JOIN users sub ON sub.id = o.submitted_by
     WHERE (CASE WHEN ? IS NOT NULL THEN o.status = ? WHEN ? = 1 THEN o.submitted_by = ? ELSE (o.status = 'approved' AND (o.deadline IS NULL OR o.deadline >= ?)) END)
       AND (? = '' OR o.title LIKE ? ESCAPE '\\' OR o.organization LIKE ? ESCAPE '\\' OR o.description LIKE ? ESCAPE '\\')
       AND (? = '' OR o.kind = ?) AND (o.target_program_id IS NULL OR o.target_program_id = ? OR ? = 1)
     ORDER BY o.deadline IS NULL, o.deadline, o.created_at DESC LIMIT ? OFFSET ?`,
    u.id, manage, manage, mine ? 1 : 0, u.id, now().slice(0, 10), q, like(q), like(q), like(q), kind, kind,
    u.program_id ?? -1, can(u, 'opportunities.approve') || u.roles.includes('teacher') ? 1 : 0, limit, offset,
  );
  res.json(rows.map(withProvenance));
});

/** Sources de référence (emploi.ci, sites de l'État) affichées aux étudiants et à la Scolarité. */
router.get('/sources', requirePerm('opportunities.read'), (_req, res) => {
  res.json(OPPORTUNITY_SOURCES);
});

/** État de la synchronisation automatique des offres emploi.ci (via l'Agence Emploi Jeunes). */
router.get('/sync', requirePerm('opportunities.read'), (_req, res) => {
  const c = config.opportunitySync;
  res.json({ enabled: config.env !== 'test' && c.everyHours > 0, everyHours: c.everyHours, sources: c.sources, via: AEJ_URL, running: isSyncRunning(), count: syncedCount(), last: lastSync() });
});

/** Lance une synchronisation tout de suite (en arrière-plan). */
router.post('/sync', requirePerm('opportunities.approve'), (req, res) => {
  if (isSyncRunning()) return res.status(409).json({ error: { code: 'sync_running', message: 'Une synchronisation est déjà en cours' } });
  audit(req, 'opportunities.sync_started', 'opportunity', null, null);
  void syncExternalOffers();
  res.status(202).json({ ok: true, running: true });
});

router.get('/:id', requirePerm('opportunities.read'), (req, res) => {
  const o = get<any>('SELECT o.*, p.code AS target_program FROM opportunities o LEFT JOIN programs p ON p.id = o.target_program_id WHERE o.id = ?', Number(req.params.id));
  if (!o) throw notFound('Opportunité');
  if (o.status !== 'approved' && o.submitted_by !== req.user!.id && !can(req.user!, 'opportunities.approve')) throw notFound('Opportunité');
  res.json(withProvenance(o));
});

const NEED_URL = 'Lien vers l’offre d’origine obligatoire (emploi.ci, site officiel…)';
const schema = z.object({
  kind: z.enum(KINDS), title: text(4, 200), organization: text(2, 160), description: text(10, 8000),
  eligibility: optText(2000), location: optText(160), deadline: isoDate.nullable().optional(),
  // Le lien vers l'offre d'origine est obligatoire : chaque opportunité doit pouvoir être vérifiée à la source.
  url: z.string(NEED_URL).trim().min(1, NEED_URL).superRefine((u, ctx) => { const r = httpUrl.safeParse(u); if (!r.success) ctx.addIssue({ code: 'custom', message: r.error.issues[0]?.message ?? 'Lien invalide' }); }),
  source: optText(120),
  target_program_id: optId,
});

const sourceOf = (b: { source?: string | null; url?: string | null }) => b.source?.trim() || sourceNameFor(b.url);

router.post('/', requirePerm('opportunities.submit', 'opportunities.approve'), (req, res) => {
  const b = parse(schema, req.body);
  const autoApprove = can(req.user!, 'opportunities.approve');
  const r = run(
    `INSERT INTO opportunities(kind, title, organization, description, eligibility, location, deadline, url, source, target_program_id, status, submitted_by, reviewed_by, reviewed_at, verified_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    b.kind, b.title, b.organization, b.description, b.eligibility ?? null, b.location ?? null, b.deadline?.slice(0, 10) ?? null, b.url ?? null, sourceOf(b),
    b.target_program_id, autoApprove ? 'approved' : 'pending', req.user!.id, autoApprove ? req.user!.id : null, autoApprove ? now() : null, autoApprove ? now() : null,
  );
  audit(req, 'opportunities.submitted', 'opportunity', r.id, { autoApprove });
  if (autoApprove) publish('opportunity.approved', { opportunityId: r.id, kind: b.kind, title: b.title, submittedBy: req.user!.id });
  else notify(usersWithPermission('opportunities.approve'), { category: 'opportunity', title: 'Opportunité à valider', body: b.title, link: '/admin/opportunites', dedupeKey: `opp-review:${r.id}` });
  res.status(201).json({ id: r.id, status: autoApprove ? 'approved' : 'pending' });
});

router.post('/:id/review', requirePerm('opportunities.approve'), (req, res) => {
  const b = parse(z.object({ decision: z.enum(['approved', 'rejected']), note: optText(1000) }), req.body);
  const o = get<any>('SELECT * FROM opportunities WHERE id = ?', Number(req.params.id));
  if (!o) throw notFound('Opportunité');
  // Approuver = avoir vérifié l'offre sur sa source : la date de vérification est affichée aux étudiants.
  run('UPDATE opportunities SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, verified_at = CASE WHEN ? = \'approved\' THEN ? ELSE verified_at END WHERE id = ?',
    b.decision, b.note ?? null, req.user!.id, now(), b.decision, now(), o.id);
  audit(req, 'opportunities.reviewed', 'opportunity', o.id, { decision: b.decision });
  notify([o.submitted_by], { category: 'opportunity', title: b.decision === 'approved' ? 'Votre opportunité est publiée' : 'Votre opportunité a été refusée', body: b.note ?? o.title, link: '/opportunites' });
  if (b.decision === 'approved') publish('opportunity.approved', { opportunityId: o.id, kind: o.kind, title: o.title, submittedBy: o.submitted_by });
  res.json({ ok: true });
});

router.put('/:id/favorite', requirePerm('opportunities.read'), (req, res) => {
  const { on } = parse(z.object({ on: z.boolean() }), req.body);
  if (on) run("INSERT OR IGNORE INTO favorites(user_id, entity, entity_id) VALUES (?, 'opportunity', ?)", req.user!.id, Number(req.params.id));
  else run("DELETE FROM favorites WHERE user_id = ? AND entity = 'opportunity' AND entity_id = ?", req.user!.id, Number(req.params.id));
  res.json({ ok: true, favorite: on });
});

/** En-têtes CSV acceptés (minuscules, sans accents) → champ de l'opportunité. */
const CSV_COLUMNS: Record<string, keyof z.input<typeof schema>> = {
  type: 'kind', kind: 'kind', titre: 'title', title: 'title', organisme: 'organization', organisation: 'organization', entreprise: 'organization',
  description: 'description', eligibilite: 'eligibility', conditions: 'eligibility', lieu: 'location', ville: 'location',
  'date limite': 'deadline', deadline: 'deadline', lien: 'url', url: 'url', source: 'source',
};
const KIND_ALIASES: Record<string, (typeof KINDS)[number]> = { stage: 'stage', stages: 'stage', bourse: 'bourse', bourses: 'bourse', concours: 'concours', formation: 'formation', emploi: 'emploi', 'offre d emploi': 'emploi' };

/** Date « 2027-02-22 » ou « 22/02/2027 » → AAAA-MM-JJ ; sinon la valeur telle quelle (refusée par la validation). */
function csvDate(v: string): string | null {
  if (!v) return null;
  const fr = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return fr ? `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}` : v;
}

export function analyseOpportunityCsv(csv: string, today = now().slice(0, 10)) {
  const table = parseCsv(csv);
  if (table.length < 2) throw badRequest('Le fichier doit contenir une ligne d’en-tête et au moins une offre');
  if (table.length - 1 > 500) throw badRequest('Un import est limité à 500 offres : découpez le fichier');
  const header = table[0].map((h) => CSV_COLUMNS[norm(h)]);
  const missing = (['kind', 'title', 'organization', 'description', 'url'] as const).filter((c) => !header.includes(c));
  if (missing.length) throw badRequest(`Colonnes manquantes : ${missing.join(', ')} (attendu : type;titre;organisme;description;eligibilite;lieu;date_limite;lien;source)`);
  const rows: (z.output<typeof schema> & { line: number })[] = [];
  const errors: { line: number; message: string }[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const raw: Record<string, unknown> = {};
    header.forEach((field, c) => { if (field) raw[field] = cells[c] ?? ''; });
    raw.kind = KIND_ALIASES[norm(String(raw.kind ?? ''))] ?? raw.kind;
    raw.deadline = csvDate(String(raw.deadline ?? ''));
    const r = schema.safeParse(raw);
    if (!r.success) { errors.push({ line, message: r.error.issues.map((x) => `${x.path.join('.') || 'ligne'} : ${x.message}`).join(' ; ') }); return; }
    if (r.data.deadline && r.data.deadline.slice(0, 10) < today) { errors.push({ line, message: `date limite déjà passée (${r.data.deadline})` }); return; }
    const key = r.data.url!;
    if (seen.has(key) || get('SELECT 1 AS x FROM opportunities WHERE url = ?', key)) { duplicates++; return; }
    seen.add(key);
    rows.push({ ...r.data, line });
  });
  return { total: table.length - 1, rows, errors, duplicates };
}

/**
 * Import CSV par la Scolarité (offres relevées sur emploi.ci ou sur un site officiel).
 * dry_run (par défaut) : aperçu sans écriture. Les offres importées sont publiées et marquées « vérifiées » à la date de l'import.
 * Les liens déjà présents sont ignorés (pas de doublon si on réimporte le même fichier).
 */
router.post('/import', requirePerm('opportunities.approve'), (req, res) => {
  const b = parse(z.object({ csv: z.string().min(10).max(1_000_000), dry_run: z.boolean().default(true) }), req.body);
  const a = analyseOpportunityCsv(b.csv);
  const summary = { total: a.total, importable: a.rows.length, duplicates: a.duplicates, errors: a.errors, preview: a.rows.slice(0, 25).map((r) => ({ line: r.line, kind: r.kind, title: r.title, organization: r.organization, deadline: r.deadline ?? null, source: sourceOf(r) })) };
  if (b.dry_run) return res.json({ ...summary, written: 0, dry_run: true });
  if (a.errors.length) return res.status(422).json({ error: { code: 'import_invalid', message: `Aucune offre importée : ${a.errors.length} ligne(s) à corriger.` }, ...summary, written: 0, dry_run: false });
  const uid = req.user!.id; const at = now();
  const ids: number[] = [];
  tx(() => {
    for (const r of a.rows) {
      ids.push(run(
        `INSERT INTO opportunities(kind, title, organization, description, eligibility, location, deadline, url, source, target_program_id, status, submitted_by, reviewed_by, reviewed_at, verified_at)
         VALUES (?,?,?,?,?,?,?,?,?,?, 'approved', ?,?,?,?)`,
        r.kind, r.title, r.organization, r.description, r.eligibility ?? null, r.location ?? null, r.deadline?.slice(0, 10) ?? null, r.url, sourceOf(r), r.target_program_id ?? null, uid, uid, at, at,
      ).id);
    }
  });
  audit(req, 'opportunities.imported', 'opportunity', null, { rows: ids.length, duplicates: a.duplicates });
  a.rows.forEach((r, i) => publish('opportunity.approved', { opportunityId: ids[i], kind: r.kind, title: r.title, submittedBy: uid }));
  res.status(201).json({ ...summary, written: ids.length, dry_run: false });
});

router.get('/alerts/me', requirePerm('opportunities.read'), (req, res) => {
  res.json(all('SELECT kind FROM opportunity_alerts WHERE user_id = ?', req.user!.id).map((r: any) => r.kind));
});

router.put('/alerts/me', requirePerm('opportunities.read'), (req, res) => {
  const { kinds } = parse(z.object({ kinds: z.array(z.enum(KINDS)) }), req.body);
  run('DELETE FROM opportunity_alerts WHERE user_id = ?', req.user!.id);
  for (const k of new Set(kinds)) run('INSERT INTO opportunity_alerts(user_id, kind) VALUES (?,?)', req.user!.id, k);
  res.json({ ok: true });
});

router.delete('/:id', requirePerm('opportunities.approve'), (req, res) => {
  const o = get<any>('SELECT * FROM opportunities WHERE id = ?', Number(req.params.id));
  if (!o) throw notFound('Opportunité');
  run('DELETE FROM opportunities WHERE id = ?', o.id);
  audit(req, 'opportunities.deleted', 'opportunity', o.id, null, 'warning');
  res.json({ ok: true });
});
