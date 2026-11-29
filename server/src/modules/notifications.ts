import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { requireAuth } from '../lib/auth.ts';
import { parse, pageParams } from '../lib/http.ts';

export const router = Router();

router.get('/', requireAuth, (req, res) => {
  const { limit, offset } = pageParams(req.query, 50);
  const unreadOnly = req.query.unread === '1';
  const category = String(req.query.category ?? '');
  const rows = all(
    `SELECT id, category, title, body, link, priority, read_at, created_at FROM notifications
     WHERE user_id = ? AND (? = 0 OR read_at IS NULL) AND (? = '' OR category = ?) ORDER BY id DESC LIMIT ? OFFSET ?`,
    req.user!.id, unreadOnly ? 1 : 0, category, category, limit, offset,
  );
  res.json({ notifications: rows, unread: get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', req.user!.id).n });
});

router.get('/unread-count', requireAuth, (req, res) => {
  res.json({ unread: get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', req.user!.id).n });
});

router.post('/:id/read', requireAuth, (req, res) => {
  run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL', now(), Number(req.params.id), req.user!.id);
  res.json({ ok: true });
});

router.post('/read-all', requireAuth, (req, res) => {
  const b = parse(z.object({ category: z.string().optional() }), req.body);
  run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND (? IS NULL OR category = ?)', now(), req.user!.id, b.category ?? null, b.category ?? null);
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, (req, res) => {
  run('DELETE FROM notifications WHERE id = ? AND user_id = ?', Number(req.params.id), req.user!.id);
  res.json({ ok: true });
});
