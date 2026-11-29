import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requireAuth, can } from '../lib/auth.ts';
import { parse, badRequest } from '../lib/http.ts';
import { courseVisibility } from './learn.ts';

export const router = Router();

/**
 * Paquet hors-ligne : données consultables sans réseau (emploi du temps, documents sauvegardés,
 * dernières annonces). Le client met ces données en cache ; chaque élément porte sa date de synchro.
 */
router.get('/bundle', requireAuth, (req, res) => {
  const u = req.user!;
  const syncedAt = now();
  const bundle: any = { syncedAt, user: { id: u.id, name: `${u.first_name} ${u.last_name}` } };

  if (can(u, 'planning.read')) {
    const scopeSql = can(u, 'planning.manage') ? '1=1' : u.roles.includes('teacher') ? 't.teacher_id = ?' : 't.group_id = ?';
    const scopeParams = can(u, 'planning.manage') ? [] : [u.roles.includes('teacher') ? u.id : u.group_id ?? -1];
    bundle.timetable = all(
      `SELECT t.id, t.kind, t.starts_at, t.ends_at, t.status, s.name AS subject, r.code AS room FROM timetable_entries t
       JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id WHERE ${scopeSql} AND t.ends_at > ? AND t.starts_at < ? ORDER BY t.starts_at`,
      ...scopeParams, new Date(Date.now() - 2 * 86400_000).toISOString(), new Date(Date.now() + 14 * 86400_000).toISOString(),
    );
  }
  if (can(u, 'learn.read')) {
    // Documents mis en favori = ressources explicitement sauvegardées pour le hors-ligne
    const v = courseVisibility(u);
    bundle.savedResources = all(
      `SELECT r.id, r.title, r.kind, r.url, c.title AS course, f.id AS file_id, f.original_name AS file_name, f.mime AS file_mime, f.size AS file_size
       FROM favorites fv JOIN course_resources r ON r.id = fv.entity_id JOIN courses c ON c.id = r.course_id LEFT JOIN files f ON f.id = r.file_id
       WHERE fv.user_id = ? AND fv.entity = 'resource' AND ${v.sql} AND r.is_current = 1`, u.id, ...v.params,
    );
  }
  if (can(u, 'campus.read')) {
    bundle.announcements = all(
      `SELECT a.id, a.title, a.summary, a.is_official, a.publish_at FROM announcements a
       WHERE a.archived = 0 AND a.publish_at <= ? AND (a.target_program_id IS NULL OR a.target_program_id = ?) ORDER BY a.publish_at DESC LIMIT 20`,
      now(), u.program_id ?? -1,
    );
  }
  res.setHeader('Cache-Control', 'private, max-age=0');
  res.json(bundle);
});

// File d'attente d'opérations effectuées hors ligne, rejouées au retour du réseau.
// Idempotent par client_op_id ; les conflits sont signalés sans écrasement silencieux.
const OP_SCHEMA = z.object({
  operations: z.array(z.object({
    client_op_id: z.string().min(6).max(80),
    type: z.enum(['goal.create', 'goal.toggle', 'favorite.set']),
    payload: z.record(z.string(), z.any()),
    at: z.string().optional(),
  })).max(100),
});

router.post('/sync', requireAuth, (req, res) => {
  const { operations } = parse(OP_SCHEMA, req.body);
  const results = operations.map((op) => {
    const already = get<any>('SELECT * FROM offline_sync_records WHERE user_id = ? AND client_op_id = ?', req.user!.id, op.client_op_id);
    if (already) return { client_op_id: op.client_op_id, status: already.status, result: already.result ? JSON.parse(already.result) : null, replayed: true };
    try {
      const result = applyOp(req.user!.id, op);
      run("INSERT INTO offline_sync_records(user_id, client_op_id, op, status, result) VALUES (?,?,?, 'applied', ?)", req.user!.id, op.client_op_id, op.type, JSON.stringify(result));
      return { client_op_id: op.client_op_id, status: 'applied', result };
    } catch (e: any) {
      const status = e?.code === 'conflict' ? 'conflict' : 'rejected';
      run('INSERT INTO offline_sync_records(user_id, client_op_id, op, status, result) VALUES (?,?,?,?,?)', req.user!.id, op.client_op_id, op.type, status, JSON.stringify({ error: e?.message }));
      return { client_op_id: op.client_op_id, status, error: e?.message };
    }
  });
  res.json({ syncedAt: now(), results });
});

function applyOp(userId: number, op: { type: string; payload: any }) {
  switch (op.type) {
    case 'goal.create': {
      const title = String(op.payload.title ?? '').trim();
      if (title.length < 2) throw badRequest('Objectif invalide');
      const r = run('INSERT INTO goals(user_id, title, target_date) VALUES (?,?,?)', userId, title.slice(0, 200), op.payload.target_date ?? null);
      return { id: r.id };
    }
    case 'goal.toggle': {
      const g = get<any>('SELECT * FROM goals WHERE id = ? AND user_id = ?', Number(op.payload.id), userId);
      if (!g) throw badRequest('Objectif introuvable');
      run('UPDATE goals SET done_at = ? WHERE id = ?', op.payload.done ? now() : null, g.id);
      return { id: g.id, done: !!op.payload.done };
    }
    case 'favorite.set': {
      const rid = Number(op.payload.resource_id);
      if (op.payload.on) run("INSERT OR IGNORE INTO favorites(user_id, entity, entity_id) VALUES (?, 'resource', ?)", userId, rid);
      else run("DELETE FROM favorites WHERE user_id = ? AND entity = 'resource' AND entity_id = ?", userId, rid);
      return { resource_id: rid, favorite: !!op.payload.on };
    }
    default:
      throw badRequest('Opération inconnue');
  }
}
