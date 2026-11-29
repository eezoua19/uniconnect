import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm } from '../lib/auth.ts';
import { parse, notFound, badRequest, text, optText } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { PERMISSIONS } from '../lib/rbac.ts';
import { NOTIFICATION_CATEGORIES } from '../lib/notify.ts';
import { EVENT_FIELDS, ROLE_CODES, SYSTEM_AUTOMATIONS, VALID_CATEGORIES, MAX_RECIPIENTS, MAX_RUNS_PER_HOUR, previewRule, safeInternalLink, type RuleRow } from '../lib/automation.ts';

/** Automatisations configurables par l'administration (droit `automation.manage`). Voir lib/automation.ts pour les garanties. */
export const router = Router();
const P = requirePerm('automation.manage');   // posée sur CHAQUE route (la documentation d'API et les revues la lisent route par route)

const condition = z.object({ field: z.string().max(40), op: z.enum(['eq', 'neq', 'contains']), value: z.string().trim().max(120) });
const audience = z.discriminatedUnion('type', [
  z.object({ type: z.literal('concerned'), field: z.string().max(40) }),
  z.object({ type: z.literal('students'), program_id: z.number().int().positive().nullable().optional(), level_id: z.number().int().positive().nullable().optional(), group_id: z.number().int().positive().nullable().optional() }),
  z.object({ type: z.literal('role'), role: z.enum(ROLE_CODES) }),
  z.object({ type: z.literal('permission'), permission: z.string().max(60) }),
]);
const ruleSchema = z.object({
  name: text(3, 80),
  event: z.string().max(60),
  conditions: z.array(condition).max(4).default([]),
  audience,
  category: z.string().max(20),
  title_tpl: text(3, 120),
  body_tpl: optText(400),
  link_tpl: optText(200),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  enabled: z.boolean().default(true),
});

/** Contrôles qui ne se règlent pas avec un simple schéma : champs existants, audience cohérente, catégorie autorisée, lien interne. */
function validate(b: z.infer<typeof ruleSchema>) {
  const ev = EVENT_FIELDS[b.event];
  if (!ev) throw badRequest('Événement inconnu');
  if (!VALID_CATEGORIES.includes(b.category)) throw badRequest('Catégorie de notification non autorisée pour une automatisation');
  for (const c of b.conditions) if (!(c.field in ev.fields)) throw badRequest(`Condition : le champ « ${c.field} » n’existe pas pour cet événement`);
  if (b.audience.type === 'concerned' && ev.fields[b.audience.field]?.kind !== 'user') throw badRequest('« Personne concernée » : choisissez un champ qui désigne une personne');
  if (b.audience.type === 'permission' && !PERMISSIONS.some((p) => p.code === (b.audience as { permission: string }).permission)) throw badRequest('Droit inconnu');
  if (b.audience.type === 'students' && !b.audience.program_id && !b.audience.level_id && !b.audience.group_id) throw badRequest('Précisez une filière, un niveau ou un groupe : un message à tous les étudiants passe par une annonce officielle');
  if (b.link_tpl && !safeInternalLink(b.link_tpl.replace(/\{\w+\}/g, '1'))) throw badRequest('Le lien doit rester interne à UniConnect (il commence par « / »)');
  for (const tpl of [b.title_tpl, b.body_tpl ?? '', b.link_tpl ?? '']) for (const m of tpl.matchAll(/\{(\w+)\}/g)) if (!(m[1] in ev.fields)) throw badRequest(`Modèle : « {${m[1]}} » n’existe pas pour cet événement`);
}

const view = (r: any) => ({ ...r, conditions: JSON.parse(r.conditions), audience: JSON.parse(r.audience), enabled: !!r.enabled });

router.get('/meta', P, (_req, res) => {
  res.json({
    events: Object.entries(EVENT_FIELDS).map(([code, e]) => ({ code, label: e.label, fields: Object.entries(e.fields).map(([k, f]) => ({ key: k, ...f })) })),
    categories: VALID_CATEGORIES.map((c) => ({ code: c, label: (NOTIFICATION_CATEGORIES as any)[c] })),
    roles: ROLE_CODES,
    limits: { maxRecipients: MAX_RECIPIENTS, maxRunsPerHour: MAX_RUNS_PER_HOUR },
    system: SYSTEM_AUTOMATIONS,
  });
});

router.get('/rules', P, (_req, res) => {
  res.json(all<any>(
    `SELECT r.*, (SELECT COUNT(*) FROM automation_runs x WHERE x.rule_id = r.id AND x.status = 'done') AS runs_done,
            (SELECT MAX(at) FROM automation_runs x WHERE x.rule_id = r.id) AS last_run
     FROM automation_rules r ORDER BY r.enabled DESC, r.id DESC`).map(view));
});

router.post('/rules', P, (req, res) => {
  const b = parse(ruleSchema, req.body);
  validate(b);
  const id = run(
    'INSERT INTO automation_rules(name, event, conditions, audience, category, title_tpl, body_tpl, link_tpl, priority, enabled, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    b.name, b.event, JSON.stringify(b.conditions), JSON.stringify(b.audience), b.category, b.title_tpl, b.body_tpl ?? null, b.link_tpl ?? null, b.priority, b.enabled ? 1 : 0, req.user!.id,
  ).id;
  audit(req, 'automation.rule_created', 'automation_rule', id, { event: b.event, audience: b.audience.type });
  res.status(201).json(view(get('SELECT * FROM automation_rules WHERE id = ?', id)));
});

router.put('/rules/:id', P, (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM automation_rules WHERE id = ?', id)) throw notFound('Règle');
  const b = parse(ruleSchema, req.body);
  validate(b);
  run('UPDATE automation_rules SET name=?, event=?, conditions=?, audience=?, category=?, title_tpl=?, body_tpl=?, link_tpl=?, priority=?, enabled=?, updated_at=? WHERE id=?',
    b.name, b.event, JSON.stringify(b.conditions), JSON.stringify(b.audience), b.category, b.title_tpl, b.body_tpl ?? null, b.link_tpl ?? null, b.priority, b.enabled ? 1 : 0, now(), id);
  audit(req, 'automation.rule_updated', 'automation_rule', id, { event: b.event });
  res.json(view(get('SELECT * FROM automation_rules WHERE id = ?', id)));
});

router.patch('/rules/:id/enabled', P, (req, res) => {
  const id = Number(req.params.id);
  const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
  if (!run('UPDATE automation_rules SET enabled = ?, updated_at = ? WHERE id = ?', enabled ? 1 : 0, now(), id).changes) throw notFound('Règle');
  audit(req, enabled ? 'automation.rule_enabled' : 'automation.rule_disabled', 'automation_rule', id);
  res.json({ ok: true });
});

router.delete('/rules/:id', P, (req, res) => {
  const id = Number(req.params.id);
  tx(() => { if (!run('DELETE FROM automation_rules WHERE id = ?', id).changes) throw notFound('Règle'); });
  audit(req, 'automation.rule_deleted', 'automation_rule', id, null, 'warning');
  res.json({ ok: true });
});

/** Essai à blanc : combien de personnes seraient prévenues avec cet exemple d'événement ? Rien n'est envoyé. */
router.post('/rules/:id/preview', P, (req, res) => {
  const rule = get<RuleRow>('SELECT * FROM automation_rules WHERE id = ?', Number(req.params.id));
  if (!rule) throw notFound('Règle');
  const { payload } = parse(z.object({ payload: z.record(z.string(), z.union([z.string().max(300), z.number()])).default({}) }), req.body);
  res.json(previewRule(rule, payload));
});

router.get('/runs', P, (req, res) => {
  const ruleId = Number(req.query.rule_id) || null;
  res.json(all(`SELECT x.id, x.rule_id, r.name AS rule_name, x.event, x.status, x.recipients, x.detail, x.at FROM automation_runs x JOIN automation_rules r ON r.id = x.rule_id
                WHERE (? IS NULL OR x.rule_id = ?) ORDER BY x.id DESC LIMIT 100`, ruleId, ruleId));
});
