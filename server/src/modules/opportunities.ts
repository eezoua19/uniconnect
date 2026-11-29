import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { requirePerm, can } from '../lib/auth.ts';
import { parse, httpUrl, notFound, forbidden, text, optText, optId, isoDate, like, pageParams } from '../lib/http.ts';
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
  res.json(rows);
});

router.get('/:id', requirePerm('opportunities.read'), (req, res) => {
  const o = get<any>('SELECT o.*, p.code AS target_program FROM opportunities o LEFT JOIN programs p ON p.id = o.target_program_id WHERE o.id = ?', Number(req.params.id));
  if (!o) throw notFound('Opportunité');
  if (o.status !== 'approved' && o.submitted_by !== req.user!.id && !can(req.user!, 'opportunities.approve')) throw notFound('Opportunité');
  res.json(o);
});

const schema = z.object({
  kind: z.enum(KINDS), title: text(4, 200), organization: text(2, 160), description: text(10, 8000),
  eligibility: optText(2000), location: optText(160), deadline: isoDate.nullable().optional(),
  url: httpUrl,
  target_program_id: optId,
});

router.post('/', requirePerm('opportunities.submit', 'opportunities.approve'), (req, res) => {
  const b = parse(schema, req.body);
  const autoApprove = can(req.user!, 'opportunities.approve');
  const r = run(
    `INSERT INTO opportunities(kind, title, organization, description, eligibility, location, deadline, url, target_program_id, status, submitted_by, reviewed_by, reviewed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    b.kind, b.title, b.organization, b.description, b.eligibility ?? null, b.location ?? null, b.deadline?.slice(0, 10) ?? null, b.url ?? null,
    b.target_program_id, autoApprove ? 'approved' : 'pending', req.user!.id, autoApprove ? req.user!.id : null, autoApprove ? now() : null,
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
  run('UPDATE opportunities SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?', b.decision, b.note ?? null, req.user!.id, now(), o.id);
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
