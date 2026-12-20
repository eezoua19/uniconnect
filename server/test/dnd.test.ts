import './env.ts';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { resetCalls } from '../src/lib/calls.ts';
import { currentSlot, decideDnd, dndState } from '../src/lib/dnd.ts';
import { planDelivery } from '../src/lib/notify.ts';

const MIN = 60_000;
const at = (ms: number) => new Date(ms).toISOString();

describe('« Ne pas déranger » : logique pure', () => {
  const t0 = Date.parse('2031-03-10T09:00:00Z');
  const slot = { starts_at: at(t0), ends_at: at(t0 + 110 * MIN), status: 'scheduled' };
  test('un créneau en cours (avec marge) est détecté, pas un créneau annulé ni lointain', () => {
    assert.ok(currentSlot([slot], t0 + 30 * MIN, 5));
    assert.ok(currentSlot([slot], t0 - 4 * MIN, 5), 'marge avant');
    assert.ok(currentSlot([slot], t0 + 114 * MIN, 5), 'marge après');
    assert.equal(currentSlot([slot], t0 - 6 * MIN, 5), null);
    assert.equal(currentSlot([slot], t0 + 116 * MIN, 5), null);
    assert.equal(currentSlot([{ ...slot, status: 'cancelled' }], t0 + 30 * MIN, 5), null, 'cours annulé : pas de silence');
  });
  test('rien ne s’active sans le choix de la personne ; les deux options sont indépendantes', () => {
    const base = { dnd_manual: 0, dnd_in_class: 0, dnd_allow_urgent: 1, dnd_buffer_min: 5 };
    assert.equal(decideDnd(null, [slot], t0 + 30 * MIN).active, false);
    assert.equal(decideDnd(base, [slot], t0 + 30 * MIN).active, false, 'en plein cours mais option « pendant les cours » décochée');
    assert.deepEqual([decideDnd({ ...base, dnd_in_class: 1 }, [slot], t0 + 30 * MIN).active, decideDnd({ ...base, dnd_in_class: 1 }, [slot], t0 + 30 * MIN).reason], [true, 'class']);
    assert.equal(decideDnd({ ...base, dnd_in_class: 1 }, [slot], t0 + 200 * MIN).active, false, 'hors cours : actif seulement pendant');
    const man = decideDnd({ ...base, dnd_manual: 1 }, [], t0 + 200 * MIN);
    assert.deepEqual([man.active, man.reason], [true, 'manual'], 'le manuel marche à toute heure, sans cours');
    assert.equal(decideDnd({ ...base, dnd_manual: 1, dnd_in_class: 1 }, [slot], t0 + 30 * MIN).reason, 'manual', 'le manuel prime');
  });
  test('en « ne pas déranger », plus de push, sauf sécurité et, si permis, urgences ; la notification reste dans l’application', () => {
    const ctx = { pushedLastHour: 0, hasPushDevice: true, nowMs: t0, settings: null, pref: null };
    const on = { active: true, reason: 'manual' as const, allowUrgent: true };
    const p = (priority: 'low' | 'normal' | 'high', category: any, dnd: any) => planDelivery({ ...ctx, category, priority, dnd });
    assert.equal(p('normal', 'campus', null).push, true);
    assert.equal(p('normal', 'campus', on).push, false);
    assert.equal(p('normal', 'campus', on).inApp, true, 'rien n’est perdu : la notification reste dans l’application');
    assert.equal(p('high', 'campus', on).push, true, 'urgence autorisée');
    assert.equal(p('high', 'campus', { ...on, allowUrgent: false }).push, false, 'urgence non autorisée par la personne');
    assert.equal(p('normal', 'security', { ...on, allowUrgent: false }).push, true, 'la sécurité du compte passe toujours');
  });
});

describe('« Ne pas déranger » : API et appels', () => {
  let w: World; let a: Client, b: Client; let conv: number; const sockets: Socket[] = [];
  before(async () => {
    w = await boot(); a = await as(w, 'stu1'); b = await as(w, 'stu2');
    conv = (await a.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
  });
  after(async () => { sockets.forEach((s) => s.close()); await w.close(); });
  beforeEach(() => resetCalls());
  const connect = (client: Client): Promise<Socket> => new Promise((resolve, reject) => {
    const s = io(w.base, { extraHeaders: { cookie: client.cookie }, transports: ['websocket'], reconnection: false });
    sockets.push(s); s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
  const call = (s: Socket, ev: string, p: any) => new Promise<any>((res) => s.emit(ev, p, res));
  const got = async (s: Socket, ev: string, ms = 400) => { let n = false; const f = () => { n = true; }; s.on(ev, f); await new Promise((r) => setTimeout(r, ms)); s.off(ev, f); return n; };

  test('par défaut rien n’est activé ; l’étudiant règle lui-même chaque option', async () => {
    const d = (await b.get('/api/auth/dnd')).json;
    assert.deepEqual([d.manual, d.in_class, d.active, d.allow_urgent, d.buffer_min], [false, false, false, true, 5]);
    const r = await b.put('/api/auth/dnd', { in_class: true, buffer_min: 10 });
    assert.deepEqual([r.json.manual, r.json.in_class, r.json.buffer_min], [false, true, 10]);
    assert.equal((await b.put('/api/auth/dnd', { buffer_min: 99 })).status, 422);
    await b.put('/api/auth/dnd', { in_class: false });
    assert.equal((await b.get('/api/auth/dnd')).json.in_class, false, 'désactivable');
    assert.equal((await (await fetch(`${w.base}/api/auth/dnd`)).status), 401);
  });
  test('réglages de silence existants intacts quand on règle « ne pas déranger »', async () => {
    await b.put('/api/auth/notification-settings', { quiet_from: '22:00', quiet_to: '06:00', utc_offset_min: 0, push_max_per_hour: 4 });
    await b.put('/api/auth/dnd', { manual: true }); await b.put('/api/auth/dnd', { manual: false });
    const s = (await b.get('/api/auth/notification-settings')).json;
    assert.deepEqual([s.quiet_from, s.quiet_to, s.push_max_per_hour], ['22:00', '06:00', 4]);
  });
  test('manuel : l’appel ne sonne pas, un « appel manqué » est laissé, puis tout redevient normal', async () => {
    await b.put('/api/auth/dnd', { manual: true });
    const sa = await connect(a), sb = await connect(b);
    const ringing = got(sb, 'call:incoming');
    const r = await call(sa, 'call:invite', { conversationId: conv });
    assert.match(r.error, /ne souhaite pas être dérangée/);
    assert.equal(await ringing, false, 'aucune sonnerie');
    assert.match(db.get<any>('SELECT body FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1', conv).body, /manqué/i);
    await b.put('/api/auth/dnd', { manual: false });
    const ok = await call(sa, 'call:invite', { conversationId: conv });
    assert.equal(ok.ok, true, 'après désactivation, l’appel passe');
    sa.close(); sb.close();
  });
  test('pendant les cours : seulement si l’étudiant a coché l’option, et pas si le cours est annulé', async () => {
    const now = Date.now();
    const sub = db.get<any>('SELECT id FROM subjects LIMIT 1').id, room = db.get<any>('SELECT id FROM rooms LIMIT 1').id;
    const e = db.run("INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, kind, starts_at, ends_at) VALUES (?,?,?,?,?,?,?)", sub, w.ids.teacher, room, w.ids.groupA, 'CM', at(now - 20 * MIN), at(now + 40 * MIN)).id;
    assert.equal(dndState(w.ids.stu2).active, false, 'option décochée : aucun silence, même en plein cours');
    await b.put('/api/auth/dnd', { in_class: true });
    const st = dndState(w.ids.stu2);
    assert.deepEqual([st.active, st.reason], [true, 'class']);
    assert.equal(dndState(w.ids.stu3).active, false, 'un autre groupe n’est pas concerné');
    assert.equal((await b.get('/api/auth/dnd')).json.active, true);
    db.run("UPDATE timetable_entries SET status = 'cancelled' WHERE id = ?", e);
    assert.equal(dndState(w.ids.stu2).active, false, 'cours annulé : la personne peut être jointe');
    db.run("UPDATE timetable_entries SET status = 'scheduled' WHERE id = ?", e);
    await b.put('/api/auth/dnd', { in_class: false });
    assert.equal(dndState(w.ids.stu2).active, false, 'désactivée à nouveau : plus aucun silence');
    db.run('DELETE FROM timetable_entries WHERE id = ?', e);
  });
});
