// UniCommunauté : connecter les étudiants entre eux.
// - Annuaire « Camarades » et profil public (accroche, compétences, liens), selon la visibilité choisie par chacun.
// - Clubs et associations : création, adhésion, responsables, fil de publications avec photos.
// - Entraide : « je cherche de l'aide » / « je peux aider », mise en relation par la messagerie existante.
// Règles communes : jamais d'e-mail, de téléphone ni de matricule ; un blocage dans la messagerie masque aussi le profil.
import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now, tx } from '../db.ts';
import { requirePerm, can, type AuthUser } from '../lib/auth.ts';
import { parse, badRequest, notFound, forbidden, conflict, text, optText, like, pageParams, httpUrl, HttpError } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';
import { claimFile, registerFileScope, removeFiles } from '../lib/files.ts';
import { announcementVisibility } from './campus.ts';

export const router = Router();

const VISIBILITY = ['campus', 'program', 'private'] as const;
export const CLUB_CATEGORIES = ['tech', 'culture', 'sport', 'solidarite', 'entrepreneuriat', 'spiritualite', 'autre'] as const;

const parseJson = <T>(v: string | null | undefined, fallback: T): T => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };

function blocked(a: number, b: number) {
  return !!get('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', a, b, b, a);
}

/** Condition SQL (alias u) : profils que `viewer` peut voir dans l'annuaire. Paramètres à passer : voir visibleParams. */
const VISIBLE_SQL = `u.status = 'active' AND (
    u.id = ? OR ? = 1 OR u.profile_visibility = 'campus' OR (u.profile_visibility = 'program' AND u.program_id IS NOT NULL AND u.program_id = ?)
  ) AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = u.id AND b.blocked_id = ?) OR (b.blocker_id = ? AND b.blocked_id = u.id))`;
const visibleParams = (v: AuthUser) => [v.id, can(v, 'users.read') ? 1 : 0, v.program_id ?? -1, v.id, v.id];

export function canSeeProfile(viewer: AuthUser, target: { id: number; status: string; profile_visibility: string; program_id: number | null }) {
  if (target.id === viewer.id) return true;
  if (target.status !== 'active') return false;
  if (blocked(viewer.id, target.id)) return false;
  if (can(viewer, 'users.read')) return true;
  if (target.profile_visibility === 'campus') return true;
  return target.profile_visibility === 'program' && target.program_id != null && target.program_id === viewer.program_id;
}

const PERSON_COLUMNS = `u.id, u.first_name, u.last_name, u.avatar_file_id, u.headline, u.skills, u.bio, u.links, u.profile_visibility,
  p.code AS program_code, p.name AS program_name, l.code AS level_code,
  (SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY r.rank DESC LIMIT 1) AS role_name`;

function person(row: any, full = false) {
  const out: any = {
    id: row.id, first_name: row.first_name, last_name: row.last_name, avatar_file_id: row.avatar_file_id,
    headline: row.headline, skills: parseJson<string[]>(row.skills, []), program_code: row.program_code, level_code: row.level_code, role_name: row.role_name,
  };
  if (full) Object.assign(out, { bio: row.bio, links: parseJson<Record<string, string>>(row.links, {}), program_name: row.program_name, profile_visibility: row.profile_visibility });
  return out;
}

// ─────────────────────────── Annuaire et profils ───────────────────────────

router.get('/people', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const { limit, offset } = pageParams(req.query, 60);
  const q = String(req.query.q ?? '').trim();
  const skill = String(req.query.skill ?? '').trim();
  const program = Number(req.query.program_id) || null;
  const level = Number(req.query.level_id) || null;
  const role = String(req.query.role ?? '');
  const rows = all<any>(
    `SELECT ${PERSON_COLUMNS} FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     WHERE ${VISIBLE_SQL} AND u.id != ?
       AND (? = '' OR u.first_name || ' ' || u.last_name LIKE ? ESCAPE '\\' OR u.last_name || ' ' || u.first_name LIKE ? ESCAPE '\\' OR COALESCE(u.headline, '') LIKE ? ESCAPE '\\')
       AND (? = '' OR u.skills LIKE ? ESCAPE '\\')
       AND (? IS NULL OR u.program_id = ?) AND (? IS NULL OR u.level_id = ?)
       AND (? = '' OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = ?))
     ORDER BY (u.program_id IS NOT NULL AND u.program_id = ?) DESC, (u.level_id IS NOT NULL AND u.level_id = ?) DESC, u.last_name, u.first_name
     LIMIT ? OFFSET ?`,
    ...visibleParams(u), u.id, q, like(q), like(q), like(q), skill, like(skill), program, program, level, level, role, role,
    u.program_id ?? -1, u.level_id ?? -1, limit, offset,
  );
  res.json(rows.map((r) => person(r)));
});

/** Filtres de l'annuaire : filières et niveaux qui comptent au moins une personne visible. */
router.get('/people-filters', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  res.json({
    programs: all(`SELECT DISTINCT p.id, p.code, p.name FROM users u JOIN programs p ON p.id = u.program_id WHERE ${VISIBLE_SQL} ORDER BY p.code`, ...visibleParams(u)),
    levels: all(`SELECT DISTINCT l.id, l.code FROM users u JOIN levels l ON l.id = u.level_id WHERE ${VISIBLE_SQL} ORDER BY l.code`, ...visibleParams(u)),
  });
});

router.get('/people/:id', requirePerm('social.use'), (req, res) => {
  const viewer = req.user!;
  const row = get<any>(`SELECT ${PERSON_COLUMNS}, u.status, u.program_id FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id WHERE u.id = ?`, Number(req.params.id));
  if (!row || !canSeeProfile(viewer, row)) throw notFound('Profil');
  const clubs = all('SELECT c.id, c.name, c.category, m.role FROM club_members m JOIN clubs c ON c.id = m.club_id WHERE m.user_id = ? AND c.archived_at IS NULL ORDER BY c.name', row.id);
  const help = all("SELECT id, kind, topic, created_at FROM help_posts WHERE user_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 10", row.id);
  res.json({ ...person(row, true), clubs, help, me: row.id === viewer.id });
});

const SKILL = z.string().trim().min(1).max(40);
const profileSchema = z.object({
  headline: optText(120),
  bio: optText(500),
  skills: z.array(SKILL).max(12).optional(),
  links: z.object({ github: httpUrl, linkedin: httpUrl, site: httpUrl }).partial().optional(),
  profile_visibility: z.enum(VISIBILITY).optional(),
});

router.patch('/me', requirePerm('social.use'), (req, res) => {
  const b = parse(profileSchema, req.body);
  const sets: string[] = []; const vals: unknown[] = [];
  if (b.headline !== undefined) { sets.push('headline = ?'); vals.push(b.headline); }
  if (b.bio !== undefined) { sets.push('bio = ?'); vals.push(b.bio); }
  if (b.skills) { sets.push('skills = ?'); vals.push(JSON.stringify([...new Set(b.skills.map((s) => s.trim()))])); }
  if (b.links) {
    const clean = Object.fromEntries(Object.entries(b.links).filter(([, v]) => typeof v === 'string' && v));
    sets.push('links = ?'); vals.push(JSON.stringify(clean));
  }
  if (b.profile_visibility) { sets.push('profile_visibility = ?'); vals.push(b.profile_visibility); }
  if (sets.length) run(`UPDATE users SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...vals, now(), req.user!.id);
  const row = get<any>(`SELECT ${PERSON_COLUMNS} FROM users u LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id WHERE u.id = ?`, req.user!.id);
  res.json(person(row, true));
});

// ─────────────────────────── Clubs et associations ───────────────────────────

function loadClub(id: number) {
  const c = get<any>('SELECT * FROM clubs WHERE id = ? AND archived_at IS NULL', id);
  if (!c) throw notFound('Club');
  return c;
}
const roleIn = (clubId: number, userId: number) => get<{ role: string }>('SELECT role FROM club_members WHERE club_id = ? AND user_id = ?', clubId, userId)?.role ?? null;
const canManageClub = (u: AuthUser, clubId: number) => roleIn(clubId, u.id) === 'lead' || can(u, 'clubs.moderate');

router.get('/clubs', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const q = String(req.query.q ?? '').trim();
  const category = String(req.query.category ?? '');
  const mine = req.query.mine === '1';
  res.json(all(
    `SELECT c.id, c.name, c.category, c.description, c.contact, c.created_at,
       (SELECT COUNT(*) FROM club_members m WHERE m.club_id = c.id) AS members,
       (SELECT role FROM club_members m WHERE m.club_id = c.id AND m.user_id = ?) AS my_role
     FROM clubs c
     WHERE c.archived_at IS NULL AND (? = '' OR c.name LIKE ? ESCAPE '\\' OR c.description LIKE ? ESCAPE '\\') AND (? = '' OR c.category = ?)
       AND (? = 0 OR EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = c.id AND m.user_id = ?))
     ORDER BY my_role IS NULL, members DESC, c.name LIMIT 100`,
    u.id, q, like(q), like(q), category, category, mine ? 1 : 0, u.id,
  ));
});

router.get('/clubs/:id', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const c = loadClub(Number(req.params.id));
  // Membres : noms et filière seulement ; une personne qui a bloqué le visiteur (ou l'inverse) n'apparaît pas
  const members = all<any>(
    `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, m.role, m.joined_at, p.code AS program_code, l.code AS level_code
     FROM club_members m JOIN users u ON u.id = m.user_id LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     WHERE m.club_id = ? AND u.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = u.id AND b.blocked_id = ?) OR (b.blocker_id = ? AND b.blocked_id = u.id))
     ORDER BY m.role = 'lead' DESC, u.last_name`,
    c.id, u.id, u.id,
  );
  res.json({ ...c, members, my_role: roleIn(c.id, u.id), can_manage: canManageClub(u, c.id) });
});

const clubSchema = z.object({
  name: text(3, 80),
  category: z.enum(CLUB_CATEGORIES),
  description: text(20, 2000),
  contact: optText(200),
});

router.post('/clubs', requirePerm('social.use'), (req, res) => {
  const b = parse(clubSchema, req.body);
  const u = req.user!;
  if (get('SELECT 1 FROM clubs WHERE name = ? COLLATE NOCASE AND archived_at IS NULL', b.name)) throw conflict('Un club porte déjà ce nom');
  // Garde-fou contre les créations en rafale : 3 clubs actifs créés au plus par personne (sauf modération)
  if (!can(u, 'clubs.moderate') && get<{ n: number }>('SELECT COUNT(*) AS n FROM clubs WHERE created_by = ? AND archived_at IS NULL', u.id)!.n >= 3)
    throw new HttpError(429, 'Vous avez déjà créé 3 clubs actifs.', 'quota');
  // Un ancien club archivé du même nom va être effacé : ses publications partent d'abord, avec leurs photos
  removeClubPosts(all<{ id: number }>('SELECT p.id FROM club_posts p JOIN clubs c ON c.id = p.club_id WHERE c.name = ? COLLATE NOCASE AND c.archived_at IS NOT NULL', b.name).map((r) => r.id));
  const id = tx(() => {
    run('DELETE FROM clubs WHERE name = ? COLLATE NOCASE AND archived_at IS NOT NULL', b.name);   // un nom d'ancien club archivé peut être repris
    const r = run('INSERT INTO clubs(name, category, description, contact, created_by) VALUES (?,?,?,?,?)', b.name, b.category, b.description, b.contact ?? null, u.id);
    run("INSERT INTO club_members(club_id, user_id, role) VALUES (?, ?, 'lead')", r.id, u.id);
    return r.id;
  });
  audit(req, 'social.club_created', 'club', id, { name: b.name });
  res.status(201).json({ id });
});

router.patch('/clubs/:id', requirePerm('social.use'), (req, res) => {
  const c = loadClub(Number(req.params.id));
  if (!canManageClub(req.user!, c.id)) throw forbidden('Seuls les responsables du club peuvent le modifier');
  const b = parse(clubSchema.partial(), req.body);
  if (b.name && get('SELECT 1 FROM clubs WHERE name = ? COLLATE NOCASE AND id != ? AND archived_at IS NULL', b.name, c.id)) throw conflict('Un club porte déjà ce nom');
  const fields = Object.entries(b).filter(([, v]) => v !== undefined);
  if (fields.length) run(`UPDATE clubs SET ${fields.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, ...fields.map(([, v]) => v ?? null), c.id);
  audit(req, 'social.club_updated', 'club', c.id, { keys: fields.map(([k]) => k) });
  res.json({ ok: true });
});

router.delete('/clubs/:id', requirePerm('social.use'), (req, res) => {
  const c = loadClub(Number(req.params.id));
  if (!canManageClub(req.user!, c.id)) throw forbidden('Seuls les responsables du club peuvent le fermer');
  run('UPDATE clubs SET archived_at = ? WHERE id = ?', now(), c.id);
  audit(req, 'social.club_archived', 'club', c.id, { name: c.name }, can(req.user!, 'clubs.moderate') && roleIn(c.id, req.user!.id) !== 'lead' ? 'warning' : 'info');
  res.json({ ok: true });
});

router.post('/clubs/:id/join', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const c = loadClub(Number(req.params.id));
  if (roleIn(c.id, u.id)) return res.json({ ok: true, already: true });
  run("INSERT INTO club_members(club_id, user_id, role) VALUES (?, ?, 'member')", c.id, u.id);
  const leads = all<{ user_id: number }>("SELECT user_id FROM club_members WHERE club_id = ? AND role = 'lead'", c.id).map((r) => r.user_id).filter((id) => id !== u.id);
  notify(leads, { category: 'community', title: `Nouveau membre dans ${c.name}`, body: `${u.first_name} ${u.last_name} a rejoint le club.`, link: `/communaute/clubs/${c.id}`, priority: 'low', dedupeKey: `club-join:${c.id}:${u.id}` });
  res.json({ ok: true });
});

router.post('/clubs/:id/leave', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const c = loadClub(Number(req.params.id));
  const role = roleIn(c.id, u.id);
  if (!role) return res.json({ ok: true });
  const others = get<{ n: number }>('SELECT COUNT(*) AS n FROM club_members WHERE club_id = ? AND user_id != ?', c.id, u.id)!.n;
  const otherLeads = get<{ n: number }>("SELECT COUNT(*) AS n FROM club_members WHERE club_id = ? AND user_id != ? AND role = 'lead'", c.id, u.id)!.n;
  if (role === 'lead' && others > 0 && otherLeads === 0)
    throw new HttpError(409, 'Nommez un autre responsable avant de quitter le club.', 'last_lead');
  tx(() => {
    run('DELETE FROM club_members WHERE club_id = ? AND user_id = ?', c.id, u.id);
    if (others === 0) run('UPDATE clubs SET archived_at = ? WHERE id = ?', now(), c.id);   // dernier membre parti : le club est fermé
  });
  res.json({ ok: true, archived: others === 0 });
});

router.post('/clubs/:id/members/:userId/role', requirePerm('social.use'), (req, res) => {
  const c = loadClub(Number(req.params.id));
  if (!canManageClub(req.user!, c.id)) throw forbidden('Seuls les responsables du club peuvent nommer un responsable');
  const target = Number(req.params.userId);
  const { role } = parse(z.object({ role: z.enum(['member', 'lead']) }), req.body);
  if (!roleIn(c.id, target)) throw notFound('Membre');
  if (role === 'member' && get<{ n: number }>("SELECT COUNT(*) AS n FROM club_members WHERE club_id = ? AND role = 'lead' AND user_id != ?", c.id, target)!.n === 0)
    throw new HttpError(409, 'Le club doit garder au moins un responsable.', 'last_lead');
  run('UPDATE club_members SET role = ? WHERE club_id = ? AND user_id = ?', role, c.id, target);
  audit(req, 'social.club_role', 'club', c.id, { user: target, role });
  if (role === 'lead') notify([target], { category: 'community', title: `Vous êtes responsable de ${c.name}`, link: `/communaute/clubs/${c.id}`, dedupeKey: `club-lead:${c.id}:${target}` });
  res.json({ ok: true });
});

// ─────────────────────────── Fil d'un club ───────────────────────────
// Lecture : toute personne qui a accès à la communauté (le fil donne envie de rejoindre). Publication : les membres du club.
// Suppression : l'auteur, un responsable du club ou la modération.

const MAX_POST_PHOTOS = 4;
const POSTS_PAGE = 10;
const POSTS_PER_HOUR = 10;

/** Publications (alias p, auteur u) lisibles par une personne : club ouvert, auteur actif, aucun blocage entre eux (sauf modération). */
const POST_VISIBLE_SQL = `u.status = 'active' AND EXISTS (SELECT 1 FROM clubs c WHERE c.id = p.club_id AND c.archived_at IS NULL)
  AND (? = 1 OR NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = p.user_id AND b.blocked_id = ?) OR (b.blocker_id = ? AND b.blocked_id = p.user_id)))`;
const postVisibleParams = (v: AuthUser) => [can(v, 'clubs.moderate') ? 1 : 0, v.id, v.id];

function loadPost(u: AuthUser, id: number) {
  const p = get<any>(`SELECT p.id, p.club_id, p.user_id FROM club_posts p JOIN users u ON u.id = p.user_id WHERE p.id = ? AND ${POST_VISIBLE_SQL}`, id, ...postVisibleParams(u));
  if (!p) throw notFound('Publication');
  return p as { id: number; club_id: number; user_id: number };
}

// Une photo suit les droits de sa publication
registerFileScope('club', (user, postId) => can(user, 'social.use')
  && !!get(`SELECT 1 FROM club_posts p JOIN users u ON u.id = p.user_id WHERE p.id = ? AND ${POST_VISIBLE_SQL}`, postId, ...postVisibleParams(user)));

/** Supprime des publications et efface leurs photos du stockage. */
export function removeClubPosts(ids: number[]) {
  if (!ids.length) return 0;
  const list = JSON.stringify(ids);
  const files = all<{ file_id: number }>('SELECT file_id FROM club_post_photos WHERE post_id IN (SELECT value FROM json_each(?))', list).map((r) => r.file_id);
  const n = run('DELETE FROM club_posts WHERE id IN (SELECT value FROM json_each(?))', list).changes;
  removeFiles(files);
  return n;
}

router.get('/clubs/:id/posts', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const c = loadClub(Number(req.params.id));
  const before = Number(req.query.before) || null;
  const only = Number(req.query.post) || null;   // une seule publication : lien d'une notification ou d'un signalement
  const rows = all<any>(
    `SELECT p.id, p.user_id, p.body, p.created_at, u.first_name, u.last_name, u.avatar_file_id,
       (SELECT m.role FROM club_members m WHERE m.club_id = p.club_id AND m.user_id = p.user_id) AS author_role,
       (SELECT json_group_array(x.file_id) FROM (SELECT f.file_id FROM club_post_photos f WHERE f.post_id = p.id ORDER BY f.ord) x) AS photos
     FROM club_posts p JOIN users u ON u.id = p.user_id
     WHERE p.club_id = ? AND ${POST_VISIBLE_SQL} AND (? IS NULL OR p.id < ?) AND (? IS NULL OR p.id = ?)
     ORDER BY p.id DESC LIMIT ?`,
    c.id, ...postVisibleParams(u), before, before, only, only, POSTS_PAGE + 1,
  );
  const manager = canManageClub(u, c.id);
  res.json({
    items: rows.slice(0, POSTS_PAGE).map((r) => ({ ...r, photos: parseJson<number[]>(r.photos, []), mine: r.user_id === u.id, can_delete: r.user_id === u.id || manager })),
    more: rows.length > POSTS_PAGE,
  });
});

const postSchema = z.object({
  body: z.string().trim().max(3000).default(''),
  photos: z.array(z.number().int().positive()).max(MAX_POST_PHOTOS).default([]),
});

router.post('/clubs/:id/posts', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const c = loadClub(Number(req.params.id));
  const role = roleIn(c.id, u.id);
  if (!role) throw forbidden('Rejoignez le club pour publier dans son fil');
  const b = parse(postSchema, req.body);
  const photos = [...new Set(b.photos)];
  if (!b.body && !photos.length) throw badRequest('Écrivez un message ou ajoutez une photo');
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  if (get<{ n: number }>('SELECT COUNT(*) AS n FROM club_posts WHERE user_id = ? AND created_at > ?', u.id, hourAgo)!.n >= POSTS_PER_HOUR)
    throw new HttpError(429, 'Vous avez beaucoup publié depuis une heure : réessayez un peu plus tard.', 'quota');
  const id = tx(() => {
    const r = run('INSERT INTO club_posts(club_id, user_id, body) VALUES (?,?,?)', c.id, u.id, b.body);
    photos.forEach((f, i) => run('INSERT INTO club_post_photos(post_id, file_id, ord) VALUES (?,?,?)', r.id, claimFile(f, u, 'club', r.id), i));
    return r.id;
  });
  const others = all<{ user_id: number }>(
    `SELECT m.user_id FROM club_members m JOIN users x ON x.id = m.user_id
     WHERE m.club_id = ? AND m.user_id != ? AND x.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = m.user_id AND b.blocked_id = ?) OR (b.blocker_id = ? AND b.blocked_id = m.user_id))`, c.id, u.id, u.id, u.id).map((r) => r.user_id);
  // Un responsable s'adresse à son club : notification normale. Entre membres : secondaire, jamais de push.
  notify(others, {
    category: 'community', title: `Nouvelle publication dans ${c.name}`, priority: role === 'lead' ? 'normal' : 'low',
    body: `${u.first_name} ${u.last_name} : ${b.body ? b.body.slice(0, 120) : photos.length > 1 ? `${photos.length} photos` : 'une photo'}`,
    link: `/communaute/clubs/${c.id}?publication=${id}`, dedupeKey: `club-post:${id}`,
  });
  res.status(201).json({ id });
});

router.delete('/club-posts/:id', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const p = loadPost(u, Number(req.params.id));
  const mine = p.user_id === u.id;
  if (!mine && !canManageClub(u, p.club_id)) throw forbidden('Seuls l’auteur et les responsables du club peuvent supprimer cette publication');
  removeClubPosts([p.id]);
  run("UPDATE reports SET status = 'resolved', handled_by = ?, handled_at = ? WHERE entity = 'club_post' AND entity_id = ? AND status = 'open'", u.id, now(), p.id);
  if (!mine) {
    audit(req, 'social.club_post_removed', 'club_post', p.id, { club: p.club_id, author: p.user_id }, 'warning');
    notify([p.user_id], { category: 'community', title: `Votre publication dans ${loadClub(p.club_id).name} a été retirée`, link: `/communaute/clubs/${p.club_id}`, dedupeKey: `club-post-removed:${p.id}` });
  }
  res.json({ ok: true });
});

router.post('/club-posts/:id/report', requirePerm('social.use'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 500) }), req.body);
  const p = loadPost(req.user!, Number(req.params.id));
  if (p.user_id === req.user!.id) throw forbidden();
  const r = run("INSERT OR IGNORE INTO reports(reporter_id, entity, entity_id, reason) VALUES (?, 'club_post', ?, ?)", req.user!.id, p.id, reason);
  if (r.changes) {
    audit(req, 'social.club_post_reported', 'club_post', p.id, null, 'warning');
    notify(usersWithPermission('clubs.moderate'), { category: 'security', title: 'Publication de club signalée', link: `/communaute/clubs/${p.club_id}?publication=${p.id}`, dedupeKey: `report:club_post:${p.id}` });
  }
  res.json({ ok: true });
});

// ─────────────────────────── Entraide ───────────────────────────

router.get('/help', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const q = String(req.query.q ?? '').trim();
  const kind = String(req.query.kind ?? '');
  const mine = req.query.mine === '1';
  const rows = all<any>(
    `SELECT h.id, h.kind, h.topic, h.details, h.status, h.created_at, h.user_id,
       u.first_name, u.last_name, u.avatar_file_id, p.code AS program_code, l.code AS level_code
     FROM help_posts h JOIN users u ON u.id = h.user_id LEFT JOIN programs p ON p.id = u.program_id LEFT JOIN levels l ON l.id = u.level_id
     WHERE (CASE WHEN ? = 1 THEN h.user_id = ? ELSE h.status = 'open' AND ${VISIBLE_SQL} END)
       AND (? = '' OR h.kind = ?) AND (? = '' OR h.topic LIKE ? ESCAPE '\\' OR COALESCE(h.details, '') LIKE ? ESCAPE '\\')
     ORDER BY h.status = 'open' DESC, (u.program_id IS NOT NULL AND u.program_id = ?) DESC, h.created_at DESC LIMIT 100`,
    mine ? 1 : 0, u.id, ...visibleParams(u), kind, kind, q, like(q), like(q), u.program_id ?? -1,
  );
  res.json(rows.map((r) => ({ ...r, mine: r.user_id === u.id })));
});

const helpSchema = z.object({ kind: z.enum(['need', 'offer']), topic: text(3, 120), details: optText(1000) });

router.post('/help', requirePerm('social.use'), (req, res) => {
  const u = req.user!;
  const b = parse(helpSchema, req.body);
  if (get<{ n: number }>("SELECT COUNT(*) AS n FROM help_posts WHERE user_id = ? AND status = 'open'", u.id)!.n >= 10)
    throw new HttpError(429, 'Vous avez déjà 10 annonces d’entraide ouvertes : fermez-en une avant d’en publier une autre.', 'quota');
  const r = run('INSERT INTO help_posts(user_id, kind, topic, details) VALUES (?,?,?,?)', u.id, b.kind, b.topic, b.details ?? null);
  res.status(201).json({ id: r.id });
});

router.post('/help/:id/close', requirePerm('social.use'), (req, res) => {
  const h = get<any>('SELECT * FROM help_posts WHERE id = ?', Number(req.params.id));
  if (!h) throw notFound('Annonce');
  const moderator = can(req.user!, 'clubs.moderate');
  if (h.user_id !== req.user!.id && !moderator) throw forbidden();
  run("UPDATE help_posts SET status = 'closed', closed_at = ? WHERE id = ?", now(), h.id);
  if (h.user_id !== req.user!.id) audit(req, 'social.help_closed_by_moderator', 'help_post', h.id, {}, 'warning');
  res.json({ ok: true });
});

// ─────────────────────────── Fil d'actualité du campus ───────────────────────────
// Un seul fil, trié par date, qui rassemble ce qui bouge : annonces, événements, opportunités, nouveaux clubs, entraide.
// Chaque source respecte ses propres droits (permission du module, ciblage des annonces, visibilité des profils).

type FeedItem = { type: 'announcement' | 'event' | 'opportunity' | 'club' | 'help'; id: number; title: string; summary: string | null; at: string; link: string; meta: Record<string, unknown> };

export function campusFeed(u: AuthUser, limit = 30): FeedItem[] {
  const since = new Date(Date.now() - 60 * 86400_000).toISOString();
  const t = now();
  const items: FeedItem[] = [];
  if (can(u, 'campus.read')) {
    const av = announcementVisibility(u);
    for (const a of all<any>(`SELECT a.id, a.title, a.summary, a.category, a.is_official, a.publish_at FROM announcements a WHERE ${av.sql} AND a.publish_at <= ? AND a.publish_at >= ? AND a.archived = 0 ORDER BY a.publish_at DESC LIMIT 15`, ...av.params, t, since))
      items.push({ type: 'announcement', id: a.id, title: a.title, summary: a.summary, at: a.publish_at, link: `/campus/${a.id}`, meta: { official: !!a.is_official, category: a.category } });
  }
  if (can(u, 'events.read')) {
    for (const e of all<any>("SELECT id, title, kind, location, starts_at, created_at FROM events WHERE status = 'published' AND starts_at > ? AND created_at >= ? ORDER BY created_at DESC LIMIT 10", t, since))
      items.push({ type: 'event', id: e.id, title: e.title, summary: e.location, at: e.created_at, link: `/evenements/${e.id}`, meta: { starts_at: e.starts_at, kind: e.kind } });
  }
  if (can(u, 'opportunities.read')) {
    for (const o of all<any>("SELECT id, title, organization, kind, deadline, COALESCE(reviewed_at, created_at) AS at FROM opportunities WHERE status = 'approved' AND (deadline IS NULL OR deadline >= ?) AND COALESCE(reviewed_at, created_at) >= ? ORDER BY at DESC LIMIT 10", t.slice(0, 10), since))
      items.push({ type: 'opportunity', id: o.id, title: o.title, summary: o.organization, at: o.at, link: `/opportunites/${o.id}`, meta: { kind: o.kind, deadline: o.deadline } });
  }
  if (can(u, 'social.use')) {
    for (const c of all<any>('SELECT c.id, c.name, c.category, c.description, c.created_at, (SELECT COUNT(*) FROM club_members m WHERE m.club_id = c.id) AS members FROM clubs c WHERE c.archived_at IS NULL AND c.created_at >= ? ORDER BY c.created_at DESC LIMIT 10', since))
      items.push({ type: 'club', id: c.id, title: c.name, summary: c.description, at: c.created_at, link: `/communaute/clubs/${c.id}`, meta: { category: c.category, members: c.members } });
    for (const h of all<any>(`SELECT h.id, h.kind, h.topic, h.details, h.created_at, u.first_name, u.last_name, h.user_id FROM help_posts h JOIN users u ON u.id = h.user_id
        WHERE h.status = 'open' AND h.created_at >= ? AND ${VISIBLE_SQL} ORDER BY h.created_at DESC LIMIT 10`, since, ...visibleParams(u)))
      items.push({ type: 'help', id: h.id, title: h.topic, summary: h.details, at: h.created_at, link: '/communaute/entraide', meta: { kind: h.kind, author: `${h.first_name} ${h.last_name}`, author_id: h.user_id, mine: h.user_id === u.id } });
  }
  return items.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0)).slice(0, limit);
}

router.get('/feed', requirePerm('social.use'), (req, res) => {
  res.json(campusFeed(req.user!, Math.min(Math.max(Number(req.query.limit) || 30, 1), 60)));
});

/** Petit résumé pour le tableau de bord : clubs de la personne et annonces d'entraide de sa filière. */
export function communitySummary(u: AuthUser) {
  return {
    myClubs: all('SELECT c.id, c.name, c.category FROM club_members m JOIN clubs c ON c.id = m.club_id WHERE m.user_id = ? AND c.archived_at IS NULL ORDER BY c.name LIMIT 5', u.id),
    help: all<any>(
      `SELECT h.id, h.kind, h.topic, h.created_at, u.first_name, u.last_name FROM help_posts h JOIN users u ON u.id = h.user_id
       WHERE h.status = 'open' AND h.user_id != ? AND ${VISIBLE_SQL} ORDER BY (u.program_id IS NOT NULL AND u.program_id = ?) DESC, h.created_at DESC LIMIT 4`,
      u.id, ...visibleParams(u), u.program_id ?? -1,
    ),
  };
}
