import { all, get, run } from '../db.ts';
import { config } from '../config.ts';
import { pushToUser } from './push.ts';
import { mailEnabled } from './mailer.ts';
import { dndState, type DndState } from './dnd.ts';

export const NOTIFICATION_CATEGORIES = {
  message: 'Messages',
  learn: 'Cours et documents',
  assignment: 'Devoirs et corrections',
  planning: 'Emploi du temps',
  campus: 'Annonces officielles',
  event: 'Événements',
  group: 'Groupes de travail',
  lost: 'Objets perdus',
  support: 'Demandes administratives',
  opportunity: 'Opportunités',
  attendance: 'Présences',
  security: 'Sécurité du compte',
  community: 'Clubs et entraide',
} as const;
export type Category = keyof typeof NOTIFICATION_CATEGORIES;

type Emitter = (userId: number, event: string, payload: unknown) => void;
let emit: Emitter = () => {};
export function setRealtimeEmitter(fn: Emitter) {
  emit = fn;
}
export function emitToUser(userId: number, event: string, payload: unknown) {
  emit(userId, event, payload);
}

export interface NotifyInput {
  category: Category;
  title: string;
  body?: string;
  link?: string;
  priority?: 'low' | 'normal' | 'high';
  /** Clé d'idempotence : la même notification n'est jamais créée deux fois pour un utilisateur. */
  dedupeKey?: string;
}

export interface DeliveryContext {
  category: Category;
  priority: 'low' | 'normal' | 'high';
  pref?: { in_app: number; email: number; push: number; digest: number } | null;
  settings?: { quiet_from: string | null; quiet_to: string | null; utc_offset_min: number; push_max_per_hour: number } | null;
  pushedLastHour: number;
  hasPushDevice: boolean;
  dnd?: DndState | null;
  nowMs: number;
}
export interface DeliveryPlan { inApp: boolean; push: boolean; emailNow: boolean; emailDigest: boolean }

/** Heure locale « HH:MM » comprise dans la plage de silence (la plage peut passer minuit, ex. 22:00 → 07:00). */
export function inQuietHours(from: string | null, to: string | null, utcOffsetMin: number, nowMs: number): boolean {
  if (!from || !to || from === to) return false;
  const d = new Date(nowMs + utcOffsetMin * 60_000);
  const cur = d.getUTCHours() * 60 + d.getUTCMinutes();
  const m = (hhmm: string) => { const [h, mi] = hhmm.split(':').map(Number); return h * 60 + mi; };
  const a = m(from), b = m(to);
  return a < b ? cur >= a && cur < b : cur >= a || cur < b;
}

/**
 * Règles de remise (pure : sans accès à la base, donc testable) :
 *  - dans l'application : toujours, sauf catégorie désactivée (la sécurité ne l'est jamais) ;
 *  - push : si autorisé pour la catégorie, jamais pour une information secondaire (« low »), jamais pendant la plage de silence
 *    (sauf urgence « high »), et au plus `push_max_per_hour` par heure (sauf urgence) ;
 *  - e-mail : une information secondaire ou une catégorie en « récapitulatif » rejoint l'e-mail quotidien ; le reste part tout de suite ;
 *  - la sécurité contourne silence, plafond et récapitulatif.
 */
export function planDelivery(c: DeliveryContext): DeliveryPlan {
  const security = c.category === 'security';
  const inApp = security || !c.pref || !!c.pref.in_app;
  if (!inApp) return { inApp: false, push: false, emailNow: false, emailDigest: false };
  const urgent = c.priority === 'high' || security;
  const pushAllowed = security || !c.pref || c.pref.push !== 0;
  const quiet = inQuietHours(c.settings?.quiet_from ?? null, c.settings?.quiet_to ?? null, c.settings?.utc_offset_min ?? 0, c.nowMs);
  const cap = c.settings?.push_max_per_hour ?? 6;
  // « Ne pas déranger » choisi par la personne : plus aucun push, sauf la sécurité du compte et, si elle l'a permis, les urgences
  const dndBlocks = !!c.dnd?.active && !(security || (urgent && c.dnd.allowUrgent));
  const push = c.hasPushDevice && pushAllowed && !dndBlocks && (urgent || (c.priority !== 'low' && !quiet && c.pushedLastHour < cap));
  const wantsEmail = !!c.pref?.email;
  const digest = !security && (c.priority === 'low' || !!c.pref?.digest);
  return { inApp, push, emailNow: wantsEmail && !digest, emailDigest: wantsEmail && digest };
}

/** Crée des notifications en respectant les préférences, les plages de silence, les plafonds et la déduplication. */
export function notify(userIds: Iterable<number>, n: NotifyInput) {
  const ids = [...new Set(userIds)];
  let created = 0;
  const nowMs = Date.now();
  const priority = n.priority ?? 'normal';
  for (const uid of ids) {
    const pref = get<any>('SELECT in_app, email, push, digest FROM notification_prefs WHERE user_id = ? AND category = ?', uid, n.category);
    const settings = get<any>('SELECT quiet_from, quiet_to, utc_offset_min, push_max_per_hour FROM notification_settings WHERE user_id = ?', uid);
    const hasPushDevice = !!get('SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1', uid);
    const pushedLastHour = hasPushDevice ? get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND pushed_at > ?', uid, new Date(nowMs - 3600_000).toISOString())!.n : 0;
    const plan = planDelivery({ category: n.category, priority, pref, settings, pushedLastHour, hasPushDevice, nowMs, dnd: dndState(uid, nowMs) });
    if (!plan.inApp) continue;
    const r = run(
      `INSERT OR IGNORE INTO notifications(user_id, category, title, body, link, priority, dedupe_key) VALUES (?,?,?,?,?,?,?)`,
      uid, n.category, n.title, n.body ?? null, n.link ?? null, priority, n.dedupeKey ?? null,
    );
    if (!r.changes) continue;
    created++;
    emit(uid, 'notification', { id: r.id, category: n.category, title: n.title, body: n.body, link: n.link, priority, created_at: new Date().toISOString() });
    if (plan.push) {
      run('UPDATE notifications SET pushed_at = ? WHERE id = ?', new Date(nowMs).toISOString(), r.id);
      // Jamais de contenu sensible sur un écran verrouillé (messages, demandes, sécurité, objets perdus : titre seul)
      const quiet = ['message', 'support', 'security', 'lost'].includes(n.category);
      void pushToUser(uid, { title: n.title, body: quiet ? undefined : n.body, link: n.link, tag: `${n.category}` }).catch(() => {});
    }
    if (plan.emailNow) {
      const u = get<{ email: string }>('SELECT email FROM users WHERE id = ?', uid);
      if (u) { queueMail(u.email, `[UniConnect] ${n.title}`, [n.body ?? '', '', config.publicUrl + (n.link ?? '')].join('\n')); run('UPDATE notifications SET emailed_at = ? WHERE id = ?', new Date(nowMs).toISOString(), r.id); }
    }
    // plan.emailDigest : la notification reste « non envoyée par e-mail » et rejoint le récapitulatif quotidien (voir sendDigests)
  }
  return created;
}

/** Récapitulatif quotidien : un seul e-mail par personne regroupant ses notifications en attente (catégories en « récapitulatif » ou secondaires). */
export function sendDigests(nowMs = Date.now()) {
  const since = new Date(nowMs - 36 * 3600_000).toISOString();
  const rows = all<any>(
    `SELECT n.id, n.user_id, n.category, n.title, n.link, u.email FROM notifications n
     JOIN users u ON u.id = n.user_id AND u.status = 'active'
     JOIN notification_prefs p ON p.user_id = n.user_id AND p.category = n.category AND p.email = 1
     WHERE n.emailed_at IS NULL AND n.read_at IS NULL AND n.created_at > ? AND n.category != 'security' AND (n.priority = 'low' OR p.digest = 1)
     ORDER BY n.user_id, n.id`, since);
  const byUser = new Map<number, any[]>();
  for (const r of rows) (byUser.get(r.user_id) ?? byUser.set(r.user_id, []).get(r.user_id)!).push(r);
  let mails = 0;
  for (const [, items] of byUser) {
    const NL = '\n';
    const lines = items.slice(0, 40).map((i) => `• ${NOTIFICATION_CATEGORIES[i.category as Category] ?? i.category} : ${i.title}${i.link ? NL + '  ' + config.publicUrl + i.link : ''}`);
    queueMail(items[0].email, `[UniConnect] Ton récapitulatif (${items.length} notification${items.length > 1 ? 's' : ''})`,
      ['Voici ce que tu n’as pas encore lu :', '', ...lines, '', 'Tu peux changer la fréquence dans Profil → Notifications.'].join(NL));
    for (const i of items) run('UPDATE notifications SET emailed_at = ? WHERE id = ?', new Date(nowMs).toISOString(), i.id);
    mails++;
  }
  return mails;
}

export function queueMail(to: string, subject: string, body: string, broadcastId: number | null = null): number {
  // Sans transport SMTP configuré, le message est conservé avec le statut « dev » (visible par les administrateurs)
  const { id } = run('INSERT INTO mail_outbox(to_email, subject, body, status, broadcast_id) VALUES (?,?,?,?,?)', to, subject, body, mailEnabled() ? 'queued' : 'dev', broadcastId);
  if (!config.isProd && !mailEnabled() && process.env.NODE_ENV !== 'test') console.log(`[mail:dev] → ${to} : ${subject}`);
  return id;
}

/** Utilisateurs ayant une permission donnée (ex. responsables à prévenir). */
export function usersWithPermission(perm: string): number[] {
  return all<{ id: number }>(
    `SELECT DISTINCT u.id FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE p.code = ? AND u.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM user_permissions up WHERE up.user_id = u.id AND up.permission_id = p.id AND up.effect = 'deny')
     UNION
     SELECT up.user_id FROM user_permissions up JOIN permissions p ON p.id = up.permission_id JOIN users u ON u.id = up.user_id
     WHERE p.code = ? AND up.effect = 'grant' AND u.status = 'active'`,
    perm, perm,
  ).map((r) => r.id);
}

/** Étudiants ciblés par une audience (filière / niveau / groupe ; null = tous). */
export function audienceStudents(t: { program_id?: number | null; level_id?: number | null; group_id?: number | null }) {
  return all<{ id: number }>(
    `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
     WHERE r.code = 'student' AND u.status = 'active'
       AND (? IS NULL OR u.program_id = ?) AND (? IS NULL OR u.level_id = ?) AND (? IS NULL OR u.group_id = ?)`,
    t.program_id ?? null, t.program_id ?? null, t.level_id ?? null, t.level_id ?? null, t.group_id ?? null, t.group_id ?? null,
  ).map((r) => r.id);
}

export function allActiveUsers() {
  return all<{ id: number }>("SELECT id FROM users WHERE status = 'active'").map((r) => r.id);
}
