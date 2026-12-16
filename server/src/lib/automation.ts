import crypto from 'node:crypto';
import { all, get, run } from '../db.ts';
import { NOTIFICATION_CATEGORIES, notify, audienceStudents, usersWithPermission, type Category } from './notify.ts';
import { onAny, type DomainEvents } from './bus.ts';

/**
 * Moteur d'automatisation : « quand [événement métier] (et [conditions]) alors prévenir [audience] ».
 *
 * Choix de conception :
 *  - une seule action, « notifier » : elle ne publie aucun événement, donc aucune boucle n'est possible ;
 *  - tout est borné : au plus 1 000 destinataires par exécution, 30 exécutions par règle et par heure ;
 *  - tout est tracé : chaque exécution (faite, ignorée ou échouée) est enregistrée avec le nombre de destinataires et la raison ;
 *  - tout est idempotent : la même règle ne notifie jamais deux fois la même personne pour le même événement (clé de déduplication) ;
 *  - les notifications respectent les préférences, plages de silence et plafonds de chacun (voir notify.ts) ;
 *  - les alertes de sécurité ne sont ni automatisables ni envoyables par une règle.
 */
export const MAX_RECIPIENTS = 1000;
export const MAX_RUNS_PER_HOUR = 30;

type FieldKind = 'user' | 'text' | 'id';
export const EVENT_FIELDS: Record<string, { label: string; fields: Record<string, { label: string; kind: FieldKind }> }> = {
  'learn.resource_published': { label: 'Une ressource de cours est publiée', fields: { courseId: { label: 'Cours (n°)', kind: 'id' }, title: { label: 'Titre', kind: 'text' }, actorId: { label: 'Auteur', kind: 'user' } } },
  'learn.assignment_created': { label: 'Un devoir est créé', fields: { courseId: { label: 'Cours (n°)', kind: 'id' }, assignmentId: { label: 'Devoir (n°)', kind: 'id' }, title: { label: 'Titre', kind: 'text' }, dueAt: { label: 'Échéance', kind: 'text' }, actorId: { label: 'Auteur', kind: 'user' } } },
  'learn.submission_graded': { label: 'Un travail est corrigé', fields: { studentId: { label: 'Étudiant', kind: 'user' }, assignmentTitle: { label: 'Devoir', kind: 'text' }, assignmentId: { label: 'Devoir (n°)', kind: 'id' } } },
  'learn.submission_received': { label: 'Un travail est déposé', fields: { studentId: { label: 'Étudiant', kind: 'user' }, teacherId: { label: 'Enseignant', kind: 'user' }, title: { label: 'Devoir', kind: 'text' }, assignmentId: { label: 'Devoir (n°)', kind: 'id' } } },
  'planning.entry_changed': { label: "L'emploi du temps change", fields: { groupId: { label: 'Groupe (n°)', kind: 'id' }, teacherId: { label: 'Enseignant', kind: 'user' }, summary: { label: 'Résumé', kind: 'text' }, kind: { label: 'Nature (created, modified, cancelled)', kind: 'text' } } },
  'lost.status_changed': { label: "Le statut d'un objet perdu change", fields: { itemId: { label: 'Objet (n°)', kind: 'id' }, reporterId: { label: 'Déclarant', kind: 'user' }, status: { label: 'Statut', kind: 'text' }, title: { label: 'Objet', kind: 'text' } } },
  'group.member_added': { label: 'Quelqu’un rejoint un groupe', fields: { userId: { label: 'Membre', kind: 'user' }, groupName: { label: 'Groupe', kind: 'text' }, groupId: { label: 'Groupe (n°)', kind: 'id' } } },
  'group.task_assigned': { label: 'Une tâche de groupe est assignée', fields: { assigneeId: { label: 'Responsable', kind: 'user' }, title: { label: 'Tâche', kind: 'text' }, groupId: { label: 'Groupe (n°)', kind: 'id' } } },
  'event.registration': { label: 'Quelqu’un s’inscrit à un événement', fields: { userId: { label: 'Participant', kind: 'user' }, title: { label: 'Événement', kind: 'text' }, eventId: { label: 'Événement (n°)', kind: 'id' } } },
  'event.cancelled': { label: 'Un événement est annulé', fields: { title: { label: 'Événement', kind: 'text' }, eventId: { label: 'Événement (n°)', kind: 'id' } } },
  'support.ticket_created': { label: 'Une demande est créée', fields: { number: { label: 'Numéro', kind: 'text' }, subject: { label: 'Objet', kind: 'text' }, serviceId: { label: 'Service (n°)', kind: 'id' } } },
  'support.ticket_updated': { label: 'Une demande est mise à jour', fields: { requesterId: { label: 'Demandeur', kind: 'user' }, number: { label: 'Numéro', kind: 'text' }, status: { label: 'Statut', kind: 'text' } } },
  'opportunity.approved': { label: 'Une opportunité est validée', fields: { kind: { label: 'Type', kind: 'text' }, title: { label: 'Titre', kind: 'text' }, opportunityId: { label: 'Opportunité (n°)', kind: 'id' } } },
  'attendance.recorded': { label: 'Une présence est enregistrée', fields: { studentId: { label: 'Étudiant', kind: 'user' }, status: { label: 'Statut', kind: 'text' } } },
};

export const ROLE_CODES = ['student', 'teacher', 'secretary', 'communication', 'officer', 'admin'] as const;

export interface Condition { field: string; op: 'eq' | 'neq' | 'contains'; value: string }
export type Audience =
  | { type: 'concerned'; field: string }
  | { type: 'students'; program_id?: number | null; level_id?: number | null; group_id?: number | null }
  | { type: 'role'; role: (typeof ROLE_CODES)[number] }
  | { type: 'permission'; permission: string };

/** Remplace {champ} par la valeur de l'événement ; un champ inconnu est laissé vide (jamais d'évaluation de code). */
export function render(tpl: string, payload: Record<string, unknown>): string {
  return tpl.replace(/\{(\w+)\}/g, (_m, k) => (Object.hasOwn(payload, k) && payload[k] != null ? String(payload[k]) : ''));
}

/** Un lien produit par un modèle doit rester interne : « / » au début, ni « // » ni protocole (pas de redirection vers un site externe). */
export function safeInternalLink(link: string): string | undefined {
  const l = link.trim();
  return /^\/(?!\/)[A-Za-z0-9\-_/.?=&%#]*$/.test(l) && !/:/.test(l) ? l : undefined;
}

export function matches(conditions: Condition[], payload: Record<string, unknown>): boolean {
  return conditions.every((c) => {
    const v = String(payload[c.field] ?? '');
    return c.op === 'eq' ? v === c.value : c.op === 'neq' ? v !== c.value : v.toLowerCase().includes(c.value.toLowerCase());
  });
}

export function resolveAudience(a: Audience, event: string, payload: Record<string, unknown>): number[] {
  let ids: number[] = [];
  if (a.type === 'concerned') {
    const f = EVENT_FIELDS[event]?.fields[a.field];
    const v = Number(payload[a.field]);
    if (f?.kind === 'user' && Number.isInteger(v) && v > 0) ids = [v];
  } else if (a.type === 'students') ids = audienceStudents(a);
  else if (a.type === 'role') ids = all<{ id: number }>("SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.code = ? AND u.status = 'active'", a.role).map((r) => r.id);
  else if (a.type === 'permission') ids = usersWithPermission(a.permission);
  // Seules des personnes actives existantes sont notifiées
  if (!ids.length) return [];
  const ph = ids.map(() => '?').join(',');
  return all<{ id: number }>(`SELECT id FROM users WHERE status = 'active' AND id IN (${ph})`, ...ids).map((r) => r.id);
}

const logRun = (ruleId: number, event: string, status: 'done' | 'skipped' | 'failed', recipients: number, detail?: string) =>
  run('INSERT INTO automation_runs(rule_id, event, status, recipients, detail) VALUES (?,?,?,?,?)', ruleId, event, status, recipients, detail ?? null);

export interface RuleRow { id: number; name: string; event: string; conditions: string; audience: string; category: string; title_tpl: string; body_tpl: string | null; link_tpl: string | null; priority: 'low' | 'normal' | 'high'; enabled: number }

/** Évalue une règle SANS rien envoyer : dit si elle se déclencherait et combien de personnes seraient prévenues. */
export function previewRule(rule: Pick<RuleRow, 'event' | 'conditions' | 'audience' | 'title_tpl' | 'body_tpl' | 'link_tpl'>, payload: Record<string, unknown>) {
  const ok = matches(JSON.parse(rule.conditions), payload);
  const recipients = ok ? resolveAudience(JSON.parse(rule.audience), rule.event, payload).filter((id) => id !== Number(payload.actorId)) : [];
  return {
    triggers: ok, recipients: recipients.length, capped: recipients.length > MAX_RECIPIENTS,
    title: render(rule.title_tpl, payload), body: rule.body_tpl ? render(rule.body_tpl, payload) : null,
    link: rule.link_tpl ? safeInternalLink(render(rule.link_tpl, payload)) ?? null : null,
  };
}

export function executeRule(rule: RuleRow, event: string, payload: Record<string, unknown>) {
  try {
    if (!matches(JSON.parse(rule.conditions), payload)) return;   // condition non remplie : pas d'exécution à tracer
    const recent = get<{ n: number }>("SELECT COUNT(*) AS n FROM automation_runs WHERE rule_id = ? AND status = 'done' AND at > ?", rule.id, new Date(Date.now() - 3600_000).toISOString())!.n;
    if (recent >= MAX_RUNS_PER_HOUR) { logRun(rule.id, event, 'skipped', 0, `plafond de ${MAX_RUNS_PER_HOUR} exécutions par heure atteint`); return; }
    // La personne à l'origine de l'action n'est jamais prévenue de sa propre action (comme pour les intégrations intégrées)
    const actor = Number(payload.actorId);
    let ids = resolveAudience(JSON.parse(rule.audience), event, payload).filter((id) => id !== actor);
    if (!ids.length) { logRun(rule.id, event, 'skipped', 0, 'aucun destinataire'); return; }
    let detail: string | undefined;
    if (ids.length > MAX_RECIPIENTS) { detail = `audience limitée à ${MAX_RECIPIENTS} sur ${ids.length}`; ids = ids.slice(0, MAX_RECIPIENTS); }
    const key = crypto.createHash('sha1').update(event + JSON.stringify(payload)).digest('hex').slice(0, 16);
    const created = notify(ids, {
      category: rule.category as Category,
      title: render(rule.title_tpl, payload).slice(0, 120) || rule.name,
      body: rule.body_tpl ? render(rule.body_tpl, payload).slice(0, 400) : undefined,
      link: rule.link_tpl ? safeInternalLink(render(rule.link_tpl, payload)) : undefined,
      priority: rule.priority,
      dedupeKey: `auto:${rule.id}:${key}`,
    });
    logRun(rule.id, event, 'done', created, detail ?? (created < ids.length ? `${ids.length - created} personne(s) non notifiée(s) (préférences ou déjà prévenues)` : undefined));
  } catch (e: any) {
    logRun(rule.id, event, 'failed', 0, String(e?.message ?? e).slice(0, 300));
  }
}

export function runAutomations(event: string, payload: Record<string, unknown>) {
  if (!(event in EVENT_FIELDS)) return;
  for (const rule of all<RuleRow>('SELECT * FROM automation_rules WHERE event = ? AND enabled = 1', event)) executeRule(rule, event, payload);
}

let registered = false;
export function registerAutomation() {
  if (registered) return;
  registered = true;
  onAny((event, payload) => runAutomations(event, payload as Record<string, unknown>));
}

export const VALID_CATEGORIES = Object.keys(NOTIFICATION_CATEGORIES).filter((c) => c !== 'security');
export type EventName = keyof DomainEvents;

/** Automatisations « système » (intégrées au code, non modifiables) : listées pour que rien ne se passe en secret. */
export const SYSTEM_AUTOMATIONS = [
  { event: 'Ressource publiée dans un cours', action: 'Prévient les étudiants du cours (sauf l’auteur)' },
  { event: 'Devoir créé', action: 'Prévient les étudiants concernés (urgent)' },
  { event: '24 h avant l’échéance d’un devoir', action: 'Rappelle aux étudiants qui n’ont pas encore rendu' },
  { event: 'Travail corrigé', action: 'Prévient l’étudiant' },
  { event: 'Emploi du temps modifié ou annulé', action: 'Prévient le groupe et l’enseignant' },
  { event: 'Annonce publiée ou programmée', action: 'Prévient l’audience ciblée (officielle : urgent)' },
  { event: 'Statut d’un objet perdu modifié', action: 'Prévient le déclarant' },
  { event: 'Nouvel objet déclaré', action: 'Cherche une correspondance (même catégorie, mots communs, 30 jours) et prévient les deux déclarants sans révéler d’informations personnelles' },
  { event: 'Ajout à un groupe / tâche assignée', action: 'Prévient la personne' },
  { event: 'Événement annulé / 24 h avant un événement', action: 'Prévient les inscrits' },
  { event: 'Demande créée ou mise à jour', action: 'Prévient le service, puis le demandeur ; escalade des demandes en retard' },
  { event: 'Opportunité validée', action: 'Prévient les étudiants abonnés à ce type' },
  { event: 'Séance de présence expirée', action: 'Marque absents les étudiants qui n’ont pas pointé' },
];
