import { Router } from 'express';
import { all, now } from '../db.ts';
import { requireAuth, can, type AuthUser } from '../lib/auth.ts';
import { like } from '../lib/http.ts';
import { courseVisibility } from './learn.ts';
import { announcementVisibility } from './campus.ts';

export const router = Router();

export interface SearchHit {
  type: string;
  id: number;
  title: string;
  snippet?: string;
  meta?: string;
  link: string;
  date?: string;
  score: number;
}

export const SEARCH_TYPES = {
  course: 'Cours',
  resource: 'Documents',
  assignment: 'Devoirs',
  announcement: 'Annonces',
  event: 'Événements',
  planning: 'Emploi du temps',
  group: 'Groupes',
  lost: 'Objets',
  opportunity: 'Opportunités',
  service: 'Services',
  place: 'Lieux',
  user: 'Personnes',
} as const;

function tokens(q: string) {
  return q
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t))
    .slice(0, 6);
}
const STOP = new Set(['les', 'des', 'une', 'pour', 'avec', 'dans', 'sur', 'est', 'quel', 'quelle', 'quels', 'quelles', 'mon', 'mes', 'ton', 'ses', 'que', 'qui', 'comment', 'ou', 'trouver', 'cherche', 'peux', 'tu', 'moi', 'aux', 'du', 'de', 'la', 'le', 'et', 'je', 'il', 'elle', 'nous', 'vous', 'quand', 'date', 'prochain', 'prochaine']);

/** Score simple : occurrences des termes, avec bonus pour le titre. */
function score(title: string, body: string, ts: string[]) {
  const t = (title ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const b = (body ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let s = 0;
  for (const k of ts) {
    if (t.includes(k)) s += 3;
    if (b.includes(k)) s += 1;
  }
  return s;
}

function snippet(body: string | null, ts: string[], len = 180) {
  if (!body) return undefined;
  const plain = body.replace(/\s+/g, ' ');
  const lower = plain.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const idx = ts.map((t) => lower.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, idx - 50);
  return (start > 0 ? '…' : '') + plain.slice(start, start + len) + (start + len < plain.length ? '…' : '');
}

/** Construit une condition OR de LIKE sur plusieurs colonnes pour chaque terme (accents tolérés côté score). */
function likeAny(cols: string[], ts: string[]) {
  if (!ts.length) return { sql: '0', params: [] as string[] };
  const parts: string[] = [];
  const params: string[] = [];
  for (const t of ts) for (const c of cols) {
    parts.push(`unaccent(${c}) LIKE ? ESCAPE '\\'`);
    params.push(like(t));
  }
  return { sql: `(${parts.join(' OR ')})`, params };
}

export function searchAll(user: AuthUser, q: string, opts: { types?: string[]; perType?: number } = {}): SearchHit[] {
  const ts = tokens(q);
  if (!ts.length) return [];
  const want = (t: string) => !opts.types?.length || opts.types.includes(t);
  const per = opts.perType ?? 6;
  const hits: SearchHit[] = [];
  const push = (h: Omit<SearchHit, 'score'>, body = '') => {
    const s = score(h.title, `${body} ${h.meta ?? ''}`, ts);
    if (s > 0) hits.push({ ...h, score: s });
  };

  if (can(user, 'learn.read') || can(user, 'learn.publish')) {
    const v = courseVisibility(user);
    if (want('course')) {
      const l = likeAny(['c.title', 'c.description', 's.name', 's.code'], ts);
      for (const r of all<any>(`SELECT c.id, c.title, c.description, s.name AS subject FROM courses c JOIN subjects s ON s.id = c.subject_id WHERE ${v.sql} AND c.status != 'archived' AND ${l.sql} LIMIT 40`, ...v.params, ...l.params)) {
        push({ type: 'course', id: r.id, title: r.title, meta: r.subject, snippet: snippet(r.description, ts), link: `/learn/cours/${r.id}` }, `${r.description ?? ''} ${r.subject}`);
      }
    }
    if (want('resource')) {
      const l = likeAny(['r.title', 'r.description', 'r.text_content', 's.name'], ts);
      for (const r of all<any>(
        `SELECT r.id, r.title, r.description, r.text_content, r.kind, c.id AS course_id, c.title AS course, s.name AS subject FROM course_resources r JOIN courses c ON c.id = r.course_id
         JOIN subjects s ON s.id = c.subject_id WHERE ${v.sql} AND r.is_current = 1 AND r.publish_at <= ? AND (r.expires_at IS NULL OR r.expires_at > ?) AND ${l.sql} LIMIT 60`,
        ...v.params, now(), now(), ...l.params,
      )) {
        push({ type: 'resource', id: r.id, title: r.title, meta: `${r.kind.toUpperCase()} · ${r.subject}`, snippet: snippet(r.text_content ?? r.description, ts), link: `/learn/cours/${r.course_id}#r${r.id}` }, `${r.description ?? ''} ${r.text_content ?? ''} ${r.subject}`);
      }
    }
    if (want('assignment')) {
      const l = likeAny(['a.title', 'a.instructions', 's.name'], ts);
      for (const r of all<any>(
        `SELECT a.id, a.title, a.instructions, a.due_at, s.name AS subject FROM assignments a JOIN courses c ON c.id = a.course_id JOIN subjects s ON s.id = c.subject_id
         WHERE ${v.sql} AND c.status = 'published' AND ${l.sql} LIMIT 30`, ...v.params, ...l.params,
      )) {
        push({ type: 'assignment', id: r.id, title: r.title, meta: `${r.subject} · à rendre le ${new Date(r.due_at).toLocaleDateString('fr-FR')}`, date: r.due_at, snippet: snippet(r.instructions, ts), link: `/learn/devoirs/${r.id}` }, `${r.instructions ?? ''} ${r.subject}`);
      }
    }
  }
  if (want('announcement') && can(user, 'campus.read')) {
    const v = announcementVisibility(user);
    const l = likeAny(['a.title', 'a.body', 'a.summary'], ts);
    for (const r of all<any>(`SELECT a.id, a.title, a.body, a.is_official, a.publish_at, a.category FROM announcements a WHERE ${v.sql} AND a.publish_at <= ? AND ${l.sql} ORDER BY a.publish_at DESC LIMIT 40`, ...v.params, now(), ...l.params)) {
      push({ type: 'announcement', id: r.id, title: r.title, meta: `${r.is_official ? 'Officiel · ' : ''}${r.category}`, date: r.publish_at, snippet: snippet(r.body, ts), link: `/campus/${r.id}` }, r.body);
    }
  }
  if (want('event') && can(user, 'events.read')) {
    const l = likeAny(['e.title', 'e.description', 'e.location'], ts);
    for (const r of all<any>(`SELECT e.id, e.title, e.description, e.starts_at, e.location FROM events e WHERE e.status = 'published' AND e.ends_at > ? AND ${l.sql} ORDER BY e.starts_at LIMIT 30`, now(), ...l.params)) {
      push({ type: 'event', id: r.id, title: r.title, meta: `${new Date(r.starts_at).toLocaleDateString('fr-FR')} · ${r.location}`, date: r.starts_at, snippet: snippet(r.description, ts), link: `/evenements/${r.id}` }, `${r.description} ${r.location}`);
    }
  }
  if (want('planning') && can(user, 'planning.read')) {
    const scopeSql = can(user, 'planning.manage') ? '1=1' : user.roles.includes('teacher') ? 't.teacher_id = ?' : 't.group_id = ?';
    const scopeParams = can(user, 'planning.manage') ? [] : [user.roles.includes('teacher') ? user.id : user.group_id ?? -1];
    const l = likeAny(['s.name', 's.code', 'r.code', 'r.name'], ts);
    for (const r of all<any>(
      `SELECT t.id, t.kind, t.starts_at, t.status, s.name AS subject, r.code AS room FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id
       WHERE ${scopeSql} AND t.ends_at > ? AND ${l.sql} ORDER BY t.starts_at LIMIT 20`, ...scopeParams, now(), ...l.params,
    )) {
      push({ type: 'planning', id: r.id, title: `${r.kind} · ${r.subject}`, meta: `${new Date(r.starts_at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Abidjan' })} · ${r.room}${r.status === 'cancelled' ? ' · annulé' : ''}`, date: r.starts_at, link: `/planning?date=${r.starts_at.slice(0, 10)}` }, `${r.subject} ${r.room}`);
    }
  }
  if (want('group') && can(user, 'groups.use')) {
    const l = likeAny(['w.name', 'w.description'], ts);
    for (const r of all<any>(
      `SELECT w.id, w.name, w.description, w.visibility FROM workgroups w WHERE (w.visibility = 'public' OR EXISTS(SELECT 1 FROM workgroup_members m WHERE m.group_id = w.id AND m.user_id = ? AND m.status = 'active')) AND ${l.sql} LIMIT 20`,
      user.id, ...l.params,
    )) push({ type: 'group', id: r.id, title: r.name, meta: r.visibility === 'public' ? 'Groupe public' : 'Mon groupe', snippet: snippet(r.description, ts), link: `/groupes/${r.id}` }, r.description ?? '');
  }
  if (want('lost') && can(user, 'lost.declare')) {
    const l = likeAny(['i.title', 'i.description', 'i.location', 'i.category'], ts);
    for (const r of all<any>(`SELECT i.id, i.title, i.description, i.kind, i.location, i.status FROM lost_items i WHERE i.hidden = 0 AND i.status NOT IN ('closed') AND ${l.sql} ORDER BY i.created_at DESC LIMIT 20`, ...l.params)) {
      push({ type: 'lost', id: r.id, title: r.title, meta: `${r.kind === 'lost' ? 'Perdu' : 'Trouvé'} · ${r.location}`, snippet: snippet(r.description, ts), link: `/trouve/${r.id}` }, `${r.description} ${r.location}`);
    }
  }
  if (want('opportunity') && can(user, 'opportunities.read')) {
    const l = likeAny(['o.title', 'o.description', 'o.organization', 'o.eligibility'], ts);
    for (const r of all<any>(`SELECT o.id, o.title, o.description, o.organization, o.deadline, o.kind FROM opportunities o WHERE o.status = 'approved' AND (o.deadline IS NULL OR o.deadline >= ?) AND ${l.sql} LIMIT 20`, now().slice(0, 10), ...l.params)) {
      push({ type: 'opportunity', id: r.id, title: r.title, meta: `${r.organization}${r.deadline ? ' · jusqu’au ' + new Date(r.deadline).toLocaleDateString('fr-FR') : ''}`, date: r.deadline, snippet: snippet(r.description, ts), link: `/opportunites/${r.id}` }, `${r.description} ${r.organization}`);
    }
  }
  if (want('service')) {
    const l = likeAny(['s.name', 's.description'], ts);
    for (const r of all<any>(`SELECT s.id, s.name, s.description, s.hours FROM services s WHERE ${l.sql} LIMIT 10`, ...l.params)) {
      push({ type: 'service', id: r.id, title: r.name, meta: r.hours ?? undefined, snippet: snippet(r.description, ts), link: `/support/nouveau?service=${r.id}` }, r.description ?? '');
    }
  }
  if (want('place') && can(user, 'map.read')) {
    const l = likeAny(['b.name', 'b.code', 'b.description'], ts);
    for (const r of all<any>(`SELECT b.id, b.name, b.code, b.description FROM map_buildings b WHERE ${l.sql} LIMIT 10`, ...l.params)) {
      push({ type: 'place', id: r.id, title: r.name, meta: r.code, snippet: snippet(r.description, ts), link: `/carte?lieu=${r.id}` }, r.description ?? '');
    }
  }
  if (want('user') && can(user, 'chat.use')) {
    const l = likeAny(["u.first_name || ' ' || u.last_name"], ts);
    for (const r of all<any>(
      `SELECT u.id, u.first_name, u.last_name, (SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY r.rank DESC LIMIT 1) AS role
       FROM users u WHERE u.status = 'active' AND u.id != ? AND ${l.sql} LIMIT 8`, user.id, ...l.params,
    )) push({ type: 'user', id: r.id, title: `${r.first_name} ${r.last_name}`, meta: r.role, link: `/chat?avec=${r.id}` });
  }

  // Tri par pertinence puis récence, et plafonnement par type
  hits.sort((a, b) => b.score - a.score || String(b.date ?? '').localeCompare(String(a.date ?? '')));
  const counts: Record<string, number> = {};
  return hits.filter((h) => (counts[h.type] = (counts[h.type] ?? 0) + 1) <= per);
}

router.get('/', requireAuth, (req, res) => {
  const q = String(req.query.q ?? '').slice(0, 200);
  const types = req.query.types ? String(req.query.types).split(',').filter((t) => t in SEARCH_TYPES) : undefined;
  const limit = Math.min(Number(req.query.limit) || 40, 100);
  const hits = searchAll(req.user!, q, { types, perType: types?.length === 1 ? limit : 6 }).slice(0, limit);
  res.json({ query: q, total: hits.length, types: SEARCH_TYPES, hits });
});
