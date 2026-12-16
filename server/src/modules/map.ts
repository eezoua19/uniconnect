import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, tx, now } from '../db.ts';
import { requirePerm } from '../lib/auth.ts';
import { parse, notFound, badRequest, text, optText, optId } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { notify, usersWithPermission } from '../lib/notify.ts';

export const router = Router();

const KINDS = ['academique', 'amphi', 'bibliotheque', 'restauration', 'administration', 'sanitaire', 'sport', 'service', 'residence'] as const;

router.get('/', requirePerm('map.read'), (_req, res) => {
  const setting = (k: string, d: string) => get<any>('SELECT value FROM settings WHERE key = ?', k)?.value ?? d;
  res.json({
    plan: { width: Number(setting('map.width', '1000')), height: Number(setting('map.height', '640')), configured: setting('map.configured', 'false') === 'true', name: setting('institution.name', 'Campus'),
      // Carte affichée : Google Maps, centrée sur cette recherche (modifiable en Super administration)
      google: setting('map.google_query', 'Université Jésuite d’Abidjan (CERAP), Abidjan') },
    buildings: all(`SELECT b.*, (SELECT COUNT(*) FROM reports r WHERE r.entity = 'map_building' AND r.entity_id = b.id AND r.status = 'open') AS open_reports FROM map_buildings b ORDER BY b.name`),
    locations: all('SELECT l.*, r.code AS room_code, r.capacity FROM map_locations l LEFT JOIN rooms r ON r.id = l.room_id ORDER BY l.name'),
    nodes: all('SELECT * FROM map_nodes'),
    edges: all('SELECT * FROM map_edges'),
  });
});

/** Itinéraire piéton : plus court chemin (Dijkstra) sur le graphe des allées configuré par l'administration. */
export function route(fromBuilding: number, toBuilding: number) {
  const nodes = all<any>('SELECT * FROM map_nodes');
  const edges = all<any>('SELECT * FROM map_edges');
  const start = nodes.find((n) => n.building_id === fromBuilding);
  const goal = nodes.find((n) => n.building_id === toBuilding);
  if (!start || !goal) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<number, { to: number; w: number }[]>();
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    const w = Math.hypot(a.x - b.x, a.y - b.y);
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ to: e.b, w });
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push({ to: e.a, w });
  }
  const dist = new Map<number, number>([[start.id, 0]]);
  const prev = new Map<number, number>();
  const open = new Set<number>([start.id]);
  const done = new Set<number>();
  while (open.size) {
    let cur = -1, best = Infinity;
    for (const id of open) if ((dist.get(id) ?? Infinity) < best) { best = dist.get(id)!; cur = id; }
    open.delete(cur);
    if (cur === goal.id) break;
    done.add(cur);
    for (const { to, w } of adj.get(cur) ?? []) {
      if (done.has(to)) continue;
      const nd = best + w;
      if (nd < (dist.get(to) ?? Infinity)) { dist.set(to, nd); prev.set(to, cur); open.add(to); }
    }
  }
  if (!dist.has(goal.id)) return null;
  const path: any[] = [];
  for (let c: number | undefined = goal.id; c !== undefined; c = prev.get(c)) path.unshift(byId.get(c));
  const scale = Number(get<any>("SELECT value FROM settings WHERE key = 'map.metres_per_unit'")?.value ?? '0.5');
  const metres = Math.round(dist.get(goal.id)! * scale);
  return { path: path.map((n) => ({ x: n.x, y: n.y })), metres, minutes: Math.max(1, Math.round(metres / 75)) };
}

router.get('/route', requirePerm('map.read'), (req, res) => {
  const r = route(Number(req.query.from), Number(req.query.to));
  if (!r) throw notFound('Itinéraire (cheminement non configuré entre ces lieux)');
  res.json(r);
});

const buildingSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: text(2, 120),
  kind: z.enum(KINDS),
  description: optText(2000),
  x: z.coerce.number().min(0), y: z.coerce.number().min(0), w: z.coerce.number().positive(), h: z.coerce.number().positive(),
  lat: z.coerce.number().min(-90).max(90).nullable().optional(),
  lng: z.coerce.number().min(-180).max(180).nullable().optional(),
  verified: z.boolean().optional(),
});

router.post('/buildings', requirePerm('map.manage'), (req, res) => {
  const b = parse(buildingSchema, req.body);
  const id = tx(() => {
    const r = run('INSERT INTO map_buildings(code, name, kind, description, x, y, w, h, lat, lng, verified, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      b.code, b.name, b.kind, b.description ?? null, b.x, b.y, b.w, b.h, b.lat ?? null, b.lng ?? null, b.verified ? 1 : 0, req.user!.id);
    // Nœud d'entrée automatiquement créé au bas du bâtiment
    run('INSERT INTO map_nodes(x, y, building_id, label) VALUES (?,?,?,?)', b.x + b.w / 2, b.y + b.h, r.id, `Entrée ${b.code}`);
    return r.id;
  });
  audit(req, 'map.building_created', 'map_building', id);
  res.status(201).json(get('SELECT * FROM map_buildings WHERE id = ?', id));
});

router.patch('/buildings/:id', requirePerm('map.manage'), (req, res) => {
  const cur = get<any>('SELECT * FROM map_buildings WHERE id = ?', Number(req.params.id));
  if (!cur) throw notFound('Bâtiment');
  const b = parse(buildingSchema.partial(), req.body);
  const fields = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (fields.length) run(`UPDATE map_buildings SET ${fields.map(([k]) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`, ...fields.map(([, v]) => v), req.user!.id, now(), cur.id);
  audit(req, 'map.building_updated', 'map_building', cur.id, b);
  res.json(get('SELECT * FROM map_buildings WHERE id = ?', cur.id));
});

router.delete('/buildings/:id', requirePerm('map.manage'), (req, res) => {
  run('DELETE FROM map_buildings WHERE id = ?', Number(req.params.id));
  audit(req, 'map.building_deleted', 'map_building', Number(req.params.id), null, 'warning');
  res.json({ ok: true });
});

router.post('/buildings/:id/locations', requirePerm('map.manage'), (req, res) => {
  const b = parse(z.object({ name: text(2, 120), kind: text(2, 40), floor: optText(20), description: optText(1000), room_id: optId }), req.body);
  if (!get('SELECT 1 FROM map_buildings WHERE id = ?', Number(req.params.id))) throw notFound('Bâtiment');
  const r = run('INSERT INTO map_locations(building_id, name, kind, floor, description, room_id) VALUES (?,?,?,?,?,?)', Number(req.params.id), b.name, b.kind, b.floor ?? null, b.description ?? null, b.room_id);
  res.status(201).json({ id: r.id });
});

/** Nœud d'entrée d'un bâtiment (créé automatiquement avec le bâtiment). */
function entranceNode(buildingId: number) {
  const n = get<any>('SELECT id FROM map_nodes WHERE building_id = ? ORDER BY id LIMIT 1', buildingId);
  if (!n) throw notFound('Entrée du bâtiment');
  return n.id as number;
}

// Tracer une allée : soit entre deux bâtiments (cas courant de l'interface), soit entre deux nœuds (points intermédiaires)
router.post('/paths', requirePerm('map.manage'), (req, res) => {
  const idf = z.coerce.number().int().positive().optional();
  const b = parse(z.object({ a: idf, b: idf, from_building: idf, to_building: idf }), req.body);
  const a = b.from_building && b.to_building ? entranceNode(b.from_building) : b.a;
  const c = b.from_building && b.to_building ? entranceNode(b.to_building) : b.b;
  if (!a || !c) throw badRequest('Indiquez deux bâtiments (from_building, to_building) ou deux nœuds (a, b)');
  if (a === c) throw badRequest('Une allée relie deux lieux distincts');
  if (!get('SELECT 1 FROM map_nodes WHERE id = ?', a) || !get('SELECT 1 FROM map_nodes WHERE id = ?', c)) throw notFound('Nœud');
  const r = run('INSERT OR IGNORE INTO map_edges(a, b) VALUES (?,?)', Math.min(a, c), Math.max(a, c));
  audit(req, 'map.path_added', 'map_edge', `${a}-${c}`);
  res.status(r.changes ? 201 : 200).json({ ok: true, created: !!r.changes });
});

router.delete('/paths/:id', requirePerm('map.manage'), (req, res) => {
  const r = run('DELETE FROM map_edges WHERE id = ?', Number(req.params.id));
  if (!r.changes) throw notFound('Allée');
  audit(req, 'map.path_removed', 'map_edge', Number(req.params.id));
  res.json({ ok: true });
});

router.delete('/locations/:id', requirePerm('map.manage'), (req, res) => {
  const r = run('DELETE FROM map_locations WHERE id = ?', Number(req.params.id));
  if (!r.changes) throw notFound('Lieu');
  res.json({ ok: true });
});

router.post('/nodes', requirePerm('map.manage'), (req, res) => {
  const b = parse(z.object({ x: z.coerce.number().min(0), y: z.coerce.number().min(0), label: optText(60) }), req.body);
  res.status(201).json({ id: run('INSERT INTO map_nodes(x, y, label) VALUES (?,?,?)', b.x, b.y, b.label ?? null).id });
});

router.post('/buildings/:id/report', requirePerm('map.read'), (req, res) => {
  const { reason } = parse(z.object({ reason: text(5, 500) }), req.body);
  const b = get<any>('SELECT * FROM map_buildings WHERE id = ?', Number(req.params.id));
  if (!b) throw notFound('Lieu');
  const r = run("INSERT OR IGNORE INTO reports(reporter_id, entity, entity_id, reason) VALUES (?, 'map_building', ?, ?)", req.user!.id, b.id, reason);
  if (r.changes) notify(usersWithPermission('map.manage'), { category: 'security', title: `Lieu signalé comme incorrect : ${b.name}`, body: reason.slice(0, 140), link: '/admin/moderation', dedupeKey: `report:map:${b.id}:${req.user!.id}` });
  res.json({ ok: true });
});
