import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm } from '../lib/auth.ts';
import { parse, notFound, forbidden, badRequest, text, optText, optId, isoDate } from '../lib/http.ts';
import { claimFile, registerFileScope } from '../lib/files.ts';
import { publish } from '../lib/bus.ts';
import { notify } from '../lib/notify.ts';
import { emitToUsers } from '../realtime.ts';

export const router = Router();

function membership(groupId: number, userId: number) {
  return get<{ role: string; status: string }>('SELECT role, status FROM workgroup_members WHERE group_id = ? AND user_id = ?', groupId, userId);
}
function activeMember(groupId: number, userId: number) {
  const m = membership(groupId, userId);
  if (!m || m.status !== 'active') throw notFound('Groupe');
  return m;
}
function lead(groupId: number, userId: number) {
  const m = activeMember(groupId, userId);
  if (m.role !== 'lead') throw forbidden('Action réservée aux responsables du groupe');
}
function log(groupId: number, actorId: number, action: string, details?: string) {
  run('INSERT INTO workgroup_activity(group_id, actor_id, action, details) VALUES (?,?,?,?)', groupId, actorId, action, details ?? null);
}
function memberIds(groupId: number) {
  return all<{ user_id: number }>("SELECT user_id FROM workgroup_members WHERE group_id = ? AND status = 'active'", groupId).map((r) => r.user_id);
}
function taskGroup(taskId: number) {
  return get<any>('SELECT t.*, p.group_id, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?', taskId);
}

registerFileScope('group', (user, groupId) => membership(groupId, user.id)?.status === 'active');

router.get('/', requirePerm('groups.use'), (req, res) => {
  const uid = req.user!.id;
  const scope = req.query.scope === 'public' ? 'public' : 'mine';
  const rows = all(
    `SELECT w.*, m.role AS my_role, m.status AS my_status, c.title AS course_title,
       (SELECT COUNT(*) FROM workgroup_members x WHERE x.group_id = w.id AND x.status = 'active') AS member_count,
       (SELECT COUNT(*) FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.group_id = w.id) AS task_count,
       (SELECT COUNT(*) FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.group_id = w.id AND t.status = 'done') AS done_count,
       (SELECT MAX(at) FROM workgroup_activity a WHERE a.group_id = w.id) AS last_activity
     FROM workgroups w LEFT JOIN workgroup_members m ON m.group_id = w.id AND m.user_id = ? LEFT JOIN courses c ON c.id = w.course_id
     WHERE ${scope === 'mine' ? 'm.user_id IS NOT NULL' : "w.visibility = 'public'"}
     ORDER BY COALESCE(last_activity, w.created_at) DESC LIMIT 100`,
    uid,
  );
  res.json(rows);
});

router.post('/', requirePerm('groups.use'), (req, res) => {
  const b = parse(z.object({ name: text(3, 100), description: optText(1000), visibility: z.enum(['public', 'private']).default('private'), course_id: optId }), req.body);
  const id = tx(() => {
    const r = run('INSERT INTO workgroups(name, description, visibility, course_id, owner_id) VALUES (?,?,?,?,?)', b.name, b.description ?? null, b.visibility, b.course_id, req.user!.id);
    run("INSERT INTO workgroup_members(group_id, user_id, role) VALUES (?,?, 'lead')", r.id, req.user!.id);
    run('INSERT INTO projects(group_id, name, created_by) VALUES (?,?,?)', r.id, 'Projet principal', req.user!.id);
    log(r.id, req.user!.id, 'Groupe créé');
    return r.id;
  });
  res.status(201).json({ id });
});

router.get('/:id', requirePerm('groups.use'), (req, res) => {
  const uid = req.user!.id;
  const g = get<any>('SELECT w.*, c.title AS course_title FROM workgroups w LEFT JOIN courses c ON c.id = w.course_id WHERE w.id = ?', Number(req.params.id));
  if (!g) throw notFound('Groupe');
  const m = membership(g.id, uid);
  const isMember = m?.status === 'active';
  if (!isMember && g.visibility !== 'public' && m?.status !== 'invited') throw notFound('Groupe');
  const members = all(
    `SELECT u.id, u.first_name, u.last_name, u.avatar_file_id, m.role, m.status, m.joined_at FROM workgroup_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ? ORDER BY m.role, u.last_name`, g.id,
  );
  if (!isMember) return res.json({ ...g, my_role: null, my_status: m?.status ?? null, members: members.filter((x: any) => x.status === 'active'), projects: [], posts: [], activity: [] });
  res.json({
    ...g,
    my_role: m!.role,
    my_status: 'active',
    members,
    projects: all(
      `SELECT p.*, (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_count FROM projects p WHERE p.group_id = ? ORDER BY p.created_at`, g.id,
    ),
    posts: all(
      `SELECT p.id, p.body, p.created_at, u.id AS author_id, u.first_name || ' ' || u.last_name AS author_name, f.id AS file_id, f.original_name AS file_name, f.size AS file_size
       FROM workgroup_posts p JOIN users u ON u.id = p.author_id LEFT JOIN files f ON f.id = p.file_id WHERE p.group_id = ? ORDER BY p.id DESC LIMIT 50`, g.id,
    ),
    activity: all(
      `SELECT a.action, a.details, a.at, u.first_name || ' ' || u.last_name AS actor FROM workgroup_activity a JOIN users u ON u.id = a.actor_id
       WHERE a.group_id = ? ORDER BY a.id DESC LIMIT 40`, g.id,
    ),
  });
});

router.patch('/:id', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  lead(gid, req.user!.id);
  const b = parse(z.object({ name: text(3, 100).optional(), description: optText(1000), visibility: z.enum(['public', 'private']).optional() }), req.body);
  const fields = Object.entries(b).filter(([, v]) => v !== undefined);
  if (fields.length) run(`UPDATE workgroups SET ${fields.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, ...fields.map(([, v]) => v), gid);
  log(gid, req.user!.id, 'Paramètres du groupe modifiés');
  res.json({ ok: true });
});

router.post('/:id/join', requirePerm('groups.use'), (req, res) => {
  const g = get<any>('SELECT * FROM workgroups WHERE id = ?', Number(req.params.id));
  if (!g) throw notFound('Groupe');
  const m = membership(g.id, req.user!.id);
  if (g.visibility !== 'public' && m?.status !== 'invited') throw forbidden('Ce groupe est sur invitation');
  run(`INSERT INTO workgroup_members(group_id, user_id) VALUES (?,?) ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'active', joined_at = ?`, g.id, req.user!.id, now());
  log(g.id, req.user!.id, 'A rejoint le groupe');
  emitToUsers(memberIds(g.id), 'group', { id: g.id });
  res.json({ ok: true });
});

router.post('/:id/leave', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  const m = activeMember(gid, req.user!.id);
  if (m.role === 'lead' && get<any>("SELECT COUNT(*) AS n FROM workgroup_members WHERE group_id = ? AND role = 'lead' AND status = 'active'", gid).n === 1 && memberIds(gid).length > 1) {
    throw badRequest('Désignez un autre responsable avant de quitter le groupe');
  }
  run('DELETE FROM workgroup_members WHERE group_id = ? AND user_id = ?', gid, req.user!.id);
  log(gid, req.user!.id, 'A quitté le groupe');
  res.json({ ok: true });
});

router.post('/:id/invite', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  lead(gid, req.user!.id);
  const { user_id } = parse(z.object({ user_id: z.coerce.number().int().positive() }), req.body);
  const target = get<any>("SELECT id, first_name, last_name FROM users WHERE id = ? AND status = 'active'", user_id);
  if (!target) throw notFound('Utilisateur');
  const r = run("INSERT OR IGNORE INTO workgroup_members(group_id, user_id, status) VALUES (?,?, 'invited')", gid, user_id);
  if (r.changes) {
    const g = get<any>('SELECT name FROM workgroups WHERE id = ?', gid);
    log(gid, req.user!.id, 'Invitation envoyée', `${target.first_name} ${target.last_name}`);
    publish('group.member_added', { groupId: gid, userId: user_id, groupName: g.name, actorId: req.user!.id });
  }
  res.json({ ok: true, alreadyMember: !r.changes });
});

router.patch('/:id/members/:userId', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  lead(gid, req.user!.id);
  const { role } = parse(z.object({ role: z.enum(['lead', 'member']) }), req.body);
  const target = Number(req.params.userId);
  if (role === 'member' && target === req.user!.id && get<any>("SELECT COUNT(*) AS n FROM workgroup_members WHERE group_id = ? AND role = 'lead'", gid).n === 1) {
    throw badRequest('Le groupe doit conserver au moins un responsable');
  }
  run("UPDATE workgroup_members SET role = ? WHERE group_id = ? AND user_id = ? AND status = 'active'", role, gid, target);
  log(gid, req.user!.id, role === 'lead' ? 'Nouveau responsable désigné' : 'Rôle de responsable retiré');
  res.json({ ok: true });
});

router.delete('/:id/members/:userId', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  lead(gid, req.user!.id);
  const target = Number(req.params.userId);
  if (target === req.user!.id) throw badRequest('Utilisez « Quitter le groupe »');
  run('DELETE FROM workgroup_members WHERE group_id = ? AND user_id = ?', gid, target);
  run('UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ? AND project_id IN (SELECT id FROM projects WHERE group_id = ?)', target, gid);
  log(gid, req.user!.id, 'Membre retiré');
  res.json({ ok: true });
});

router.post('/:id/posts', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  activeMember(gid, req.user!.id);
  const b = parse(z.object({ body: optText(4000), file_id: optId }), req.body);
  if (!b.body && !b.file_id) throw badRequest('Message vide');
  const id = tx(() => {
    const r = run('INSERT INTO workgroup_posts(group_id, author_id, body) VALUES (?,?,?)', gid, req.user!.id, b.body ?? null);
    if (b.file_id) run('UPDATE workgroup_posts SET file_id = ? WHERE id = ?', claimFile(b.file_id, req.user!, 'group', gid), r.id);
    log(gid, req.user!.id, b.file_id ? 'Fichier partagé' : 'Message publié');
    return r.id;
  });
  emitToUsers(memberIds(gid), 'group', { id: gid });
  res.status(201).json({ id });
});

router.post('/:id/projects', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  activeMember(gid, req.user!.id);
  const b = parse(z.object({ name: text(2, 120), description: optText(2000), due_on: isoDate.optional().nullable() }), req.body);
  const r = run('INSERT INTO projects(group_id, name, description, due_on, created_by) VALUES (?,?,?,?,?)', gid, b.name, b.description ?? null, b.due_on?.slice(0, 10) ?? null, req.user!.id);
  log(gid, req.user!.id, 'Projet créé', b.name);
  res.status(201).json({ id: r.id });
});

router.get('/:id/tasks', requirePerm('groups.use'), (req, res) => {
  const gid = Number(req.params.id);
  activeMember(gid, req.user!.id);
  const projectId = Number(req.query.project_id) || null;
  res.json(all(
    `SELECT t.*, p.name AS project_name, u.first_name || ' ' || u.last_name AS assignee_name,
       (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id) AS comment_count
     FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.assignee_id
     WHERE p.group_id = ? AND (? IS NULL OR t.project_id = ?) ORDER BY t.status, t.position, t.id`,
    gid, projectId, projectId,
  ));
});

const taskSchema = z.object({
  title: text(2, 200),
  description: optText(4000),
  status: z.enum(['todo', 'doing', 'review', 'done']).default('todo'),
  assignee_id: optId,
  due_on: isoDate.optional().nullable(),
  position: z.coerce.number().optional(),
});

router.post('/projects/:projectId/tasks', requirePerm('groups.use'), (req, res) => {
  const p = get<any>('SELECT * FROM projects WHERE id = ?', Number(req.params.projectId));
  if (!p) throw notFound('Projet');
  activeMember(p.group_id, req.user!.id);
  const b = parse(taskSchema, req.body);
  if (b.assignee_id && membership(p.group_id, b.assignee_id)?.status !== 'active') throw badRequest('La personne assignée doit être membre du groupe');
  const pos = b.position ?? (get<any>('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM tasks WHERE project_id = ? AND status = ?', p.id, b.status).n);
  const r = run('INSERT INTO tasks(project_id, title, description, status, assignee_id, due_on, position, created_by) VALUES (?,?,?,?,?,?,?,?)',
    p.id, b.title, b.description ?? null, b.status, b.assignee_id, b.due_on?.slice(0, 10) ?? null, pos, req.user!.id);
  log(p.group_id, req.user!.id, 'Tâche créée', b.title);
  if (b.assignee_id && b.assignee_id !== req.user!.id) publish('group.task_assigned', { taskId: r.id, groupId: p.group_id, assigneeId: b.assignee_id, title: b.title, actorId: req.user!.id });
  emitToUsers(memberIds(p.group_id), 'group', { id: p.group_id });
  res.status(201).json(get('SELECT * FROM tasks WHERE id = ?', r.id));
});

const STATUS_LABEL = { todo: 'À faire', doing: 'En cours', review: 'En révision', done: 'Terminé' };

router.patch('/tasks/:id', requirePerm('groups.use'), (req, res) => {
  const t = taskGroup(Number(req.params.id));
  if (!t) throw notFound('Tâche');
  activeMember(t.group_id, req.user!.id);
  const b = parse(taskSchema.partial(), req.body);
  if (b.assignee_id && membership(t.group_id, b.assignee_id)?.status !== 'active') throw badRequest('La personne assignée doit être membre du groupe');
  const fields = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === 'due_on' && v ? String(v).slice(0, 10) : v]);
  if (fields.length) run(`UPDATE tasks SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...fields.map(([, v]) => v), now(), t.id);
  if (b.status && b.status !== t.status) log(t.group_id, req.user!.id, `Tâche « ${t.title} » → ${STATUS_LABEL[b.status]}`);
  if (b.assignee_id && b.assignee_id !== t.assignee_id && b.assignee_id !== req.user!.id) publish('group.task_assigned', { taskId: t.id, groupId: t.group_id, assigneeId: b.assignee_id, title: t.title, actorId: req.user!.id });
  emitToUsers(memberIds(t.group_id), 'group', { id: t.group_id });
  res.json(get('SELECT * FROM tasks WHERE id = ?', t.id));
});

router.delete('/tasks/:id', requirePerm('groups.use'), (req, res) => {
  const t = taskGroup(Number(req.params.id));
  if (!t) throw notFound('Tâche');
  const m = activeMember(t.group_id, req.user!.id);
  if (m.role !== 'lead' && t.created_by !== req.user!.id) throw forbidden('Seul l’auteur ou un responsable supprime une tâche');
  run('DELETE FROM tasks WHERE id = ?', t.id);
  log(t.group_id, req.user!.id, 'Tâche supprimée', t.title);
  emitToUsers(memberIds(t.group_id), 'group', { id: t.group_id });
  res.json({ ok: true });
});

router.get('/tasks/:id/comments', requirePerm('groups.use'), (req, res) => {
  const t = taskGroup(Number(req.params.id));
  if (!t) throw notFound('Tâche');
  activeMember(t.group_id, req.user!.id);
  res.json(all(`SELECT c.*, u.first_name || ' ' || u.last_name AS author_name FROM task_comments c JOIN users u ON u.id = c.author_id WHERE c.task_id = ? ORDER BY c.id`, t.id));
});

router.post('/tasks/:id/comments', requirePerm('groups.use'), (req, res) => {
  const t = taskGroup(Number(req.params.id));
  if (!t) throw notFound('Tâche');
  activeMember(t.group_id, req.user!.id);
  const { body } = parse(z.object({ body: text(1, 2000) }), req.body);
  const r = run('INSERT INTO task_comments(task_id, author_id, body) VALUES (?,?,?)', t.id, req.user!.id, body);
  if (t.assignee_id && t.assignee_id !== req.user!.id) {
    notify([t.assignee_id], { category: 'group', title: `Commentaire sur « ${t.title} »`, body: body.slice(0, 140), link: `/groupes/${t.group_id}`, dedupeKey: `taskc:${r.id}` });
  }
  res.status(201).json({ id: r.id });
});
