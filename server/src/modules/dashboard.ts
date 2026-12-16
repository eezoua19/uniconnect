import { Router } from 'express';
import { all, get, now } from '../db.ts';
import { requireAuth, can } from '../lib/auth.ts';
import { courseVisibility } from './learn.ts';
import { announcementVisibility } from './campus.ts';
import { communitySummary } from './social.ts';

export const router = Router();

/** Début (lundi 00:00) et fin (lundi suivant) de la semaine en cours, en UTC (heure d'Abidjan). */
export function weekBounds(d = new Date()): [string, string] {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = new Date(start); end.setUTCDate(end.getUTCDate() + 7);
  return [start.toISOString(), end.toISOString()];
}

router.get('/', requireAuth, (req, res) => {
  const u = req.user!;
  const t = now();
  const common = {
    role: u.primaryRole,
    notifications: get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', u.id).n,
    unreadMessages: get<any>(
      `SELECT COUNT(*) AS n FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ? AND cm.left_at IS NULL
       WHERE m.id > cm.last_read_id AND m.sender_id != ? AND m.deleted_at IS NULL`, u.id, u.id,
    ).n,
  };

  if (u.roles.includes('student')) {
    const v = courseVisibility(u);
    const av = announcementVisibility(u);
    const scopeSql = 't.group_id = ?';
    return res.json({
      ...common,
      nextClasses: all(
        `SELECT t.kind, t.starts_at, t.ends_at, t.status, s.name AS subject, r.code AS room FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id
         WHERE ${scopeSql} AND t.ends_at > ? AND t.status != 'cancelled' ORDER BY t.starts_at LIMIT 4`, u.group_id ?? -1, t,
      ),
      // Semaine en cours (lundi → dimanche, heure d'Abidjan = UTC) : tous les créneaux du groupe, passés compris, pour « Ma journée » et « Ma semaine »
      week: all(
        `SELECT t.kind, t.starts_at, t.ends_at, t.status, s.name AS subject, r.code AS room, r.name AS room_name FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id
         WHERE ${scopeSql} AND t.starts_at >= ? AND t.starts_at < ? AND t.status != 'cancelled' ORDER BY t.starts_at`, u.group_id ?? -1, ...weekBounds(),
      ),
      upcomingExams: all(
        `SELECT t.starts_at, t.ends_at, s.name AS subject, r.code AS room, r.name AS room_name FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id
         WHERE ${scopeSql} AND t.kind = 'EXAMEN' AND t.starts_at > ? AND t.status != 'cancelled' ORDER BY t.starts_at LIMIT 3`, u.group_id ?? -1, t,
      ),
      dueAssignments: all(
        `SELECT a.id, a.title, a.due_at, s.name AS subject, sb.status FROM assignments a JOIN courses c ON c.id = a.course_id JOIN subjects s ON s.id = c.subject_id
         LEFT JOIN submissions sb ON sb.assignment_id = a.id AND sb.student_id = ? WHERE ${v.sql} AND a.due_at > ? AND (sb.status IS NULL OR sb.status != 'graded') ORDER BY a.due_at LIMIT 5`, u.id, ...v.params, t,
      ),
      recentResources: all(
        `SELECT r.id, r.title, r.kind, c.id AS course_id, c.title AS course FROM course_resources r JOIN courses c ON c.id = r.course_id
         WHERE ${v.sql} AND r.is_current = 1 AND r.publish_at <= ? ORDER BY r.created_at DESC LIMIT 5`, ...v.params, t,
      ),
      announcements: all(`SELECT a.id, a.title, a.is_official, a.publish_at FROM announcements a WHERE ${av.sql} AND a.publish_at <= ? AND a.archived = 0 ORDER BY a.pinned DESC, a.publish_at DESC LIMIT 4`, ...av.params, t),
      events: all("SELECT id, title, starts_at, location FROM events WHERE status = 'published' AND starts_at > ? ORDER BY starts_at LIMIT 3", t),
      opportunities: all("SELECT id, title, organization, deadline FROM opportunities WHERE status = 'approved' AND (deadline IS NULL OR deadline >= ?) ORDER BY deadline IS NULL, deadline LIMIT 3", t.slice(0, 10)),
      community: can(u, 'social.use') ? communitySummary(u) : null,
    });
  }

  if (u.roles.includes('teacher')) {
    return res.json({
      ...common,
      courses: get<any>("SELECT COUNT(*) AS n FROM courses WHERE teacher_id = ? AND status = 'published'", u.id).n,
      toGrade: all(
        `SELECT a.id, a.title, c.title AS course, COUNT(sb.id) AS pending FROM assignments a JOIN courses c ON c.id = a.course_id
         JOIN submissions sb ON sb.assignment_id = a.id AND sb.status = 'submitted' WHERE c.teacher_id = ? GROUP BY a.id ORDER BY MAX(sb.submitted_at) DESC LIMIT 6`, u.id,
      ),
      nextClasses: all(
        `SELECT t.kind, t.starts_at, t.status, s.name AS subject, r.code AS room, g.name AS grp FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id
         JOIN class_groups g ON g.id = t.group_id WHERE t.teacher_id = ? AND t.ends_at > ? AND t.status != 'cancelled' ORDER BY t.starts_at LIMIT 4`, u.id, t,
      ),
      openSessions: all("SELECT id, title, closes_at FROM attendance_sessions WHERE teacher_id = ? AND status = 'open'", u.id),
      submissions7d: get<any>(
        `SELECT COUNT(*) AS n FROM submissions sb JOIN assignments a ON a.id = sb.assignment_id JOIN courses c ON c.id = a.course_id WHERE c.teacher_id = ? AND sb.submitted_at > ?`,
        u.id, new Date(Date.now() - 7 * 86400_000).toISOString(),
      ).n,
    });
  }

  // Responsable / administrateur / super administrateur : raccourcis vers leurs espaces
  const panel: any = { ...common, tiles: [] };
  if (can(u, 'support.handle') || can(u, 'support.supervise')) {
    const serviceScope = can(u, 'support.supervise') ? '1=1' : `service_id IN (SELECT service_id FROM service_staff WHERE user_id = ${Number(u.id)})`;
    panel.tickets = {
      open: get<any>(`SELECT COUNT(*) AS n FROM tickets WHERE ${serviceScope} AND status NOT IN ('resolved','closed')`).n,
      overdue: get<any>(`SELECT COUNT(*) AS n FROM tickets WHERE ${serviceScope} AND status NOT IN ('resolved','closed') AND due_at < ?`, t).n,
    };
  }
  if (can(u, 'moderation.handle')) panel.moderation = get<any>("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'").n;
  if (can(u, 'opportunities.approve')) panel.pendingOpportunities = get<any>("SELECT COUNT(*) AS n FROM opportunities WHERE status = 'pending'").n;
  if (can(u, 'users.read')) panel.users = get<any>('SELECT COUNT(*) AS n FROM users').n;
  if (can(u, 'security.read')) {
    panel.security = {
      failed24h: get<any>('SELECT COUNT(*) AS n FROM login_history WHERE success = 0 AND created_at > ?', new Date(Date.now() - 86400_000).toISOString()).n,
      locked: get<any>('SELECT COUNT(*) AS n FROM users WHERE locked_until > ?', t).n,
    };
  }
  if (can(u, 'stats.global')) {
    panel.overview = {
      byRole: all("SELECT r.code, r.name, COUNT(ur.user_id) AS n FROM roles r LEFT JOIN user_roles ur ON ur.role_id = r.id GROUP BY r.id ORDER BY r.rank"),
      courses: get<any>("SELECT COUNT(*) AS n FROM courses WHERE status = 'published'").n,
      messages7d: get<any>('SELECT COUNT(*) AS n FROM messages WHERE created_at > ?', new Date(Date.now() - 7 * 86400_000).toISOString()).n,
      groups: get<any>('SELECT COUNT(*) AS n FROM workgroups').n,
      events: get<any>("SELECT COUNT(*) AS n FROM events WHERE status = 'published'").n,
      lastBackup: get<any>('SELECT created_at, status FROM backups ORDER BY id DESC LIMIT 1') ?? null,
    };
  }
  res.json(panel);
});
