// Tâches planifiées légères (sans dépendance externe) : publication différée,
// rappels de devoirs et d'événements, fermeture des séances de présence expirées.
import { all, get, run, now } from './db.ts';
import { publish } from './lib/bus.ts';
import { notify, audienceStudents, sendDigests } from './lib/notify.ts';
import { flushMail } from './lib/mailer.ts';
import { config } from './config.ts';
import { createBackup } from './lib/backup.ts';
import { purgeOrphanFiles } from './lib/files.ts';
import { maybeSyncExternalOffers } from './lib/opportunitySync.ts';
import { purgeStatuses } from './modules/status.ts';
import { closeDuePolls, sendReminders, sendScheduled } from './modules/chatPlus.ts';
import { purgePreviews } from './lib/linkPreview.ts';
import { purgeOldPreregistrations } from './modules/admissions.ts';
import { remindClassesAndDeadlines } from './lib/reminders.ts';
import { tickTournaments } from './modules/tournaments.ts';
import { checkDisk } from './lib/diskwatch.ts';

let timer: NodeJS.Timeout | undefined;
let lastPurge = 0;

/** Supprime les données techniques périmées (durées : config.retention). Ne touche jamais au journal d'audit. */
export function purgeExpired(nowMs = Date.now()) {
  const before = (days: number) => new Date(nowMs - days * 86400_000).toISOString();
  const r = config.retention;
  return {
    preregistrations: purgeOldPreregistrations(nowMs),
    sessions: run('DELETE FROM sessions WHERE (expires_at < ? OR revoked_at IS NOT NULL) AND COALESCE(revoked_at, expires_at) < ?', new Date(nowMs).toISOString(), before(r.sessions)).changes,
    passwordResets: run('DELETE FROM password_resets WHERE expires_at < ?', before(1)).changes,
    emailVerifications: run('DELETE FROM email_verifications WHERE expires_at < ?', before(1)).changes,
    // Un compte jamais confirmé libère son adresse et son matricule après 3 jours
    unconfirmedAccounts: run("DELETE FROM users WHERE status = 'pending' AND created_at < ?", before(3)).changes,
    loginHistory: run('DELETE FROM login_history WHERE created_at < ?', before(r.loginHistory)).changes,
    notifications: run('DELETE FROM notifications WHERE read_at IS NOT NULL AND read_at < ?', before(r.readNotifications)).changes,
    mail: run("DELETE FROM mail_outbox WHERE status IN ('sent','failed') AND created_at < ?", before(r.mail)).changes,
    statuses: purgeStatuses(nowMs),
    linkPreviews: purgePreviews(nowMs),
    orphanFiles: purgeOrphanFiles(nowMs),
  };
}

export function tick() {
  const t = now();

  // messagerie : messages programmés, rappels, sondages arrivés à leur terme
  sendScheduled(t);
  sendReminders(t);
  closeDuePolls(t);

  // Tournois de jeux : annonce de l'ouverture, puis du résultat
  tickTournaments(t);

  // Annonces programmées arrivées à échéance
  for (const a of all<any>('SELECT id FROM announcements WHERE notified_at IS NULL AND publish_at <= ? AND archived = 0', t)) {
    run('UPDATE announcements SET notified_at = ? WHERE id = ?', t, a.id);
    publish('campus.announcement_published', { announcementId: a.id });
  }

  // Rappels de dernière minute : cours dans 15 minutes, devoir à rendre dans moins de 2 heures
  remindClassesAndDeadlines();

  // Rappel 24 h avant l'échéance d'un devoir (une seule fois)
  const soon = new Date(Date.now() + 24 * 3600_000).toISOString();
  for (const a of all<any>(
    `SELECT a.*, c.program_id, c.level_id, c.group_id FROM assignments a JOIN courses c ON c.id = a.course_id
     WHERE a.reminded_at IS NULL AND a.due_at > ? AND a.due_at <= ? AND c.status = 'published'`, t, soon,
  )) {
    run('UPDATE assignments SET reminded_at = ? WHERE id = ?', t, a.id);
    const students = audienceStudents({ program_id: a.program_id, level_id: a.level_id, group_id: a.group_id })
      .filter((id) => !get('SELECT 1 FROM submissions WHERE assignment_id = ? AND student_id = ?', a.id, id));
    notify(students, { category: 'assignment', title: 'Rappel : devoir à rendre demain', body: a.title, link: `/learn/devoirs/${a.id}`, priority: 'high', dedupeKey: `remind:asg:${a.id}` });
  }

  // Rappel 24 h avant un événement, aux inscrits
  for (const e of all<any>('SELECT * FROM events WHERE reminded_at IS NULL AND starts_at > ? AND starts_at <= ? AND status = ?', t, soon, 'published')) {
    run('UPDATE events SET reminded_at = ? WHERE id = ?', t, e.id);
    const regs = all<{ user_id: number }>("SELECT user_id FROM event_registrations WHERE event_id = ? AND status = 'registered'", e.id).map((r) => r.user_id);
    notify(regs, { category: 'event', title: 'Rappel : événement demain', body: `${e.title} — ${e.location}`, link: `/evenements/${e.id}`, dedupeKey: `remind:evt:${e.id}` });
  }

  // Récapitulatif quotidien par e-mail (à partir de 07 h UTC, une seule fois par jour)
  const today = t.slice(0, 10);
  if (new Date().getUTCHours() >= 7 && get<{ value: string }>("SELECT value FROM settings WHERE key = 'digest.last_day'")?.value !== today) {
    run("INSERT INTO settings(key, value) VALUES ('digest.last_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", today);
    sendDigests();
  }

  // Fermeture automatique des séances de présence expirées (marque les absents)
  for (const s of all<any>("SELECT * FROM attendance_sessions WHERE status = 'open' AND closes_at < ?", t)) {
    run("UPDATE attendance_sessions SET status = 'closed' WHERE id = ?", s.id);
    for (const st of all<any>("SELECT id FROM users WHERE group_id = ? AND status = 'active'", s.group_id)) {
      run("INSERT OR IGNORE INTO attendance_records(session_id, student_id, status, method) VALUES (?,?, 'absent', 'manual')", s.id, st.id);
    }
  }

  // Escalade des tickets en retard non traités
  for (const ticket of all<any>("SELECT * FROM tickets WHERE escalated = 0 AND status NOT IN ('resolved','closed') AND due_at < ?", t)) {
    run('UPDATE tickets SET escalated = 1 WHERE id = ?', ticket.id);
    const supervisors = all<{ id: number }>(
      `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id
       WHERE p.code = 'support.supervise' AND u.status = 'active'`,
    ).map((r) => r.id);
    notify(supervisors, { category: 'support', title: `Demande en retard escaladée (${ticket.number})`, body: ticket.subject, link: `/support/${ticket.id}`, priority: 'high', dedupeKey: `escal:${ticket.id}` });
  }
}

/** Sauvegarde automatique : une par période (BACKUP_EVERY_HOURS) si la dernière réussie est plus ancienne. Jamais en test. */
let lastDiskCheck = 0;
/** Alerte les administrateurs quand l'espace disque devient bas (contrôle toutes les 30 min). */
function diskWatch() {
  if (config.env === 'test' || Date.now() - lastDiskCheck < 30 * 60_000) return;
  lastDiskCheck = Date.now();
  try { checkDisk(); } catch (e) { console.error('[disque]', e); }
}

function autoBackup() {
  if (config.env === 'test' || config.backupEveryHours <= 0) return;
  try {
    const last = get<any>("SELECT created_at FROM backups WHERE status = 'ok' ORDER BY id DESC LIMIT 1");
    if (last && Date.now() - Date.parse(last.created_at.includes('Z') ? last.created_at : last.created_at.replace(' ', 'T') + 'Z') < config.backupEveryHours * 3600_000) return;
    createBackup(null);
  } catch (e) { console.error('[backup auto]', e); }
}

export function startScheduler(intervalMs = 60_000) {
  stopScheduler();
  timer = setInterval(() => {
    try { tick(); } catch (e) { console.error('[scheduler]', e); }
    flushMail().catch((e) => console.error('[mail]', e?.message));
    autoBackup();
    diskWatch();
    try { maybeSyncExternalOffers(); } catch (e) { console.error('[opportunités]', e); }
    if (Date.now() - lastPurge > 6 * 3600_000) { lastPurge = Date.now(); try { purgeExpired(); } catch (e) { console.error('[purge]', e); } }
  }, intervalMs);
  timer.unref?.();
}
export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
