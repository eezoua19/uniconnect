import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';

let w: World;
let s1: Client, s2: Client, s3: Client, officer: Client, comms: Client;
before(async () => {
  w = await boot();
  [s1, s2, s3, officer, comms] = await Promise.all(['stu1', 'stu2', 'stu3', 'officer', 'comms'].map((k) => as(w, k)));
});
after(() => w.close());

const target = () => ({ target_program_id: w.ids.prog, target_level_id: w.ids.l2 });

describe('Publications : confirmation de lecture, relance, mur', () => {
  let id: number;
  test('une publication ordinaire est marquée lue dès l’ouverture, une publication à confirmer attend le bouton', async () => {
    const plain = await officer.post('/api/campus/announcements', { title: 'Annonce ordinaire', body: 'Contenu de l’annonce ordinaire.', category: 'annonce', ...target() });
    assert.equal(plain.status, 201);
    assert.equal((await s1.get(`/api/campus/announcements/${plain.json.id}`)).json.read_at != null, true, 'ouverture = lecture');
    const must = await officer.post('/api/campus/announcements', { title: 'À confirmer', body: 'Merci de confirmer votre lecture.', category: 'annonce', requires_ack: true, ...target() });
    id = must.json.id;
    const view = await s1.get(`/api/campus/announcements/${id}`);
    assert.equal(view.json.requires_ack, 1); assert.equal(view.json.read_at, null, 'ouvrir ne suffit pas');
    const r = await s1.post(`/api/campus/announcements/${id}/read`, {});
    assert.equal(r.status, 200); assert.ok(r.json.read_at);
    assert.equal((await s1.get(`/api/campus/announcements/${id}`)).json.read_at, r.json.read_at);
    assert.equal((await s1.post(`/api/campus/announcements/${id}/read`, {})).json.read_at, r.json.read_at, 'idempotent');
  });
  test('confirmer solde la notification liée', async () => {
    const n = db.get<any>('SELECT read_at FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu1, `ann:${id}`);
    assert.ok(n?.read_at, 'la notification de l’annonce est marquée lue');
  });
  test('on ne peut pas confirmer une publication qu’on ne voit pas', async () => {
    assert.equal((await s3.post(`/api/campus/announcements/${id}/read`, {})).status, 404);
  });
  test('le suivi nominatif est réservé à ceux qui publient : lus, total, étudiants restants', async () => {
    assert.equal((await s1.get(`/api/campus/announcements/${id}/reads`)).status, 403);
    const r = await officer.get(`/api/campus/announcements/${id}/reads`);
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 2, 'stu1 et stu2 sont en GL L2');
    assert.equal(r.json.read, 1);
    assert.deepEqual(r.json.pending.map((p: any) => p.id), [w.ids.stu2]);
  });
  test('la relance notifie seulement ceux qui n’ont pas lu, une fois par jour', async () => {
    assert.equal((await s1.post(`/api/campus/announcements/${id}/remind`, {})).status, 403);
    const r = await officer.post(`/api/campus/announcements/${id}/remind`, {});
    assert.equal(r.json.reminded, 1);
    assert.ok(db.get<any>('SELECT 1 AS x FROM notifications WHERE user_id = ? AND dedupe_key LIKE ?', w.ids.stu2, `annr:${id}:%`));
    assert.equal(db.get<any>('SELECT 1 AS x FROM notifications WHERE user_id = ? AND dedupe_key LIKE ?', w.ids.stu1, `annr:${id}:%`), undefined);
    await officer.post(`/api/campus/announcements/${id}/remind`, {});
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND dedupe_key LIKE ?', w.ids.stu2, `annr:${id}:%`).n, 1, 'pas de doublon le même jour');
    await s2.post(`/api/campus/announcements/${id}/read`, {});
    assert.equal((await officer.get(`/api/campus/announcements/${id}/reads`)).json.pending.length, 0);
  });
  test('l’aperçu d’audience compte les étudiants visés', async () => {
    assert.equal((await s1.get('/api/campus/announcements/audience')).status, 403);
    assert.equal((await officer.get(`/api/campus/announcements/audience?program_id=${w.ids.prog}&level_id=${w.ids.l2}`)).json.count, 2);
    assert.equal((await officer.get(`/api/campus/announcements/audience?group_id=${w.ids.groupB}`)).json.count, 1);
    assert.equal((await officer.get('/api/campus/announcements/audience')).json.count, 3, 'sans cible : tous les étudiants actifs');
  });
  test('modifier une publication ne remet pas à zéro ses options', async () => {
    const o = await comms.post('/api/campus/announcements', { title: 'Officielle épinglée', body: 'Contenu officiel important.', category: 'communique', is_official: true, pinned: true, requires_ack: true });
    assert.equal((await comms.patch(`/api/campus/announcements/${o.json.id}`, { archived: false })).status, 200);
    const row = db.get<any>('SELECT is_official, pinned, requires_ack FROM announcements WHERE id = ?', o.json.id);
    assert.deepEqual([row.is_official, row.pinned, row.requires_ack], [1, 1, 1]);
  });
  test('le mur place l’épinglée officielle d’abord, sans publications invisibles ni archivées', async () => {
    const wall = await s1.get('/api/campus/wall');
    assert.equal(wall.status, 200);
    assert.ok(wall.json.length >= 2 && wall.json.length <= 8);
    assert.equal(wall.json[0].pinned, 1); assert.equal(wall.json[0].is_official, 1);
    const hidden = await officer.post('/api/campus/announcements', { title: 'Réservé SIR', body: 'Contenu pour une autre filière.', category: 'annonce', target_program_id: w.ids.prog2 });
    assert.ok(!(await s1.get('/api/campus/wall')).json.some((a: any) => a.id === hidden.json.id));
    assert.ok((await s3.get('/api/campus/wall')).json.some((a: any) => a.id === hidden.json.id));
    await officer.patch(`/api/campus/announcements/${hidden.json.id}`, { archived: true });
    assert.ok(!(await s3.get('/api/campus/wall')).json.some((a: any) => a.id === hidden.json.id));
  });
});

describe('Rapport de diffusion', () => {
  test('programmée puis envoyée : le rapport suit l’état, les appareils abonnés et les ouvertures', async () => {
    const comm = comms;
    const future = new Date(Date.now() + 3 * 3600_000).toISOString();
    const a = await comm.post('/api/campus/announcements', { title: 'Bonne rentrée', body: 'Bienvenue à toutes et à tous.', category: 'annonce', publish_at: future });
    assert.equal(a.status, 201);
    const sched = (await comm.get(`/api/campus/announcements/${a.json.id}/delivery`)).json;
    assert.equal(sched.state, 'scheduled'); assert.equal(sched.notified, 0); assert.ok(sched.audience >= 3);
    // modification avant l'envoi, puis avancée à maintenant : la publication part
    assert.equal((await comm.patch(`/api/campus/announcements/${a.json.id}`, { title: 'Bonne rentrée à tous', publish_at: new Date(Date.now() - 1000).toISOString() })).status, 200);
    db.run("INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth) VALUES (?, 'https://push.example/x', 'k', 'a')", w.ids.stu1);
    const sent = (await comm.get(`/api/campus/announcements/${a.json.id}/delivery`)).json;
    assert.equal(sent.state, 'sent'); assert.equal(sent.with_device, 1);
    // un étudiant ouvre : la notification est soldée (ouverte)
    db.run("INSERT OR IGNORE INTO notifications(user_id, category, title, dedupe_key) VALUES (?, 'campus', 'Bonne rentrée', ?)", w.ids.stu1, `ann:${a.json.id}`);
    await s1.get(`/api/campus/announcements/${a.json.id}`);
    const after = (await comm.get(`/api/campus/announcements/${a.json.id}/delivery`)).json;
    assert.equal(after.notified, 1); assert.equal(after.opened, 1);
    assert.equal((await s1.get(`/api/campus/announcements/${a.json.id}/delivery`)).status, 403, 'réservé aux publieurs');
  });
});
