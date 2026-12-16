import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';

let w: World;
let officer: Client, s1: Client, s3: Client, teacher: Client;
before(async () => { w = await boot(); officer = await as(w, 'secretary'); s1 = await as(w, 'stu1'); s3 = await as(w, 'stu3'); teacher = await as(w, 'teacher'); });
after(() => w.close());

// Un créneau demain 08:00–10:00 (heure UTC) pour ne dépendre d'aucun fuseau
const at = (h: number, dayOffset = 1) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + dayOffset); d.setUTCHours(h, 0, 0, 0); return d.toISOString(); };
const slot = (o: Record<string, unknown> = {}) => ({ subject_id: w.ids.subjA, teacher_id: w.ids.teacher, room_id: w.ids.room1, group_id: w.ids.groupA, kind: 'CM', starts_at: at(8), ends_at: at(10), ...o });
let entry: number;

describe('UniPlanning — création et conflits', () => {
  test('un étudiant ne peut pas créer de créneau', async () => {
    assert.equal((await s1.post('/api/planning', slot())).status, 403);
    assert.equal((await teacher.post('/api/planning', slot())).status, 403);
  });
  test('un responsable crée un créneau valide', async () => {
    const r = await officer.post('/api/planning', slot());
    assert.equal(r.status, 201); entry = r.json.id;
  });
  test('détecte les conflits de salle, d’enseignant et de groupe qui se chevauchent', async () => {
    const room = await officer.post('/api/planning', slot({ teacher_id: w.ids.teacher2, group_id: w.ids.groupB, subject_id: w.ids.subjB, starts_at: at(9), ends_at: at(11) }));
    assert.equal(room.status, 409); assert.equal(room.json.error.details.conflicts[0].conflict_on, 'salle');
    const teach = await officer.post('/api/planning', slot({ room_id: w.ids.room2, group_id: w.ids.groupB, subject_id: w.ids.subjB, starts_at: at(9), ends_at: at(11) }));
    assert.equal(teach.status, 409); assert.equal(teach.json.error.details.conflicts[0].conflict_on, 'enseignant');
    const grp = await officer.post('/api/planning', slot({ room_id: w.ids.room2, teacher_id: w.ids.teacher2, starts_at: at(9), ends_at: at(11) }));
    assert.equal(grp.status, 409); assert.equal(grp.json.error.details.conflicts[0].conflict_on, 'groupe');
  });
  test('des créneaux adjacents (fin = début) ne sont pas en conflit', async () => {
    const r = await officer.post('/api/planning', slot({ starts_at: at(10), ends_at: at(12) }));
    assert.equal(r.status, 201);
  });
  test('rejette une matière qui ne correspond pas au groupe, une durée > 8 h et des heures inversées', async () => {
    assert.equal((await officer.post('/api/planning', slot({ subject_id: w.ids.subjB, starts_at: at(14), ends_at: at(15) }))).status, 400);
    assert.equal((await officer.post('/api/planning', slot({ starts_at: at(7, 3), ends_at: at(19, 3) }))).status, 400);
    assert.equal((await officer.post('/api/planning', slot({ starts_at: at(12, 3), ends_at: at(10, 3) }))).status, 400);
  });
  test('avertit quand l’effectif dépasse la capacité de la salle', async () => {
    const r = await officer.post('/api/planning/check', slot({ room_id: w.ids.room2, teacher_id: w.ids.teacher2, starts_at: at(15), ends_at: at(16) }));
    assert.match(r.json.capacityWarning, /capacité/);
  });
  test('la vérification en direct ne crée rien', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM timetable_entries').n;
    await officer.post('/api/planning/check', slot({ starts_at: at(16), ends_at: at(17) }));
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM timetable_entries').n, before);
  });
});

describe('UniPlanning — consultation et notifications', () => {
  test('un étudiant ne voit que le planning de son groupe', async () => {
    await officer.post('/api/planning', slot({ group_id: w.ids.groupB, subject_id: w.ids.subjB, teacher_id: w.ids.teacher2, room_id: w.ids.room2, starts_at: at(8, 2), ends_at: at(9, 2) }));
    const a = (await s1.get('/api/planning')).json.entries; const b = (await s3.get('/api/planning')).json.entries;
    assert.ok(a.length >= 1 && a.every((e: any) => e.group_id === w.ids.groupA));
    assert.ok(b.length >= 1 && b.every((e: any) => e.group_id === w.ids.groupB));
  });
  test('un étudiant ne peut pas consulter le planning d’un autre groupe via le paramètre group_id', async () => {
    const r = (await s1.get(`/api/planning?group_id=${w.ids.groupB}`)).json.entries;
    assert.ok(r.every((e: any) => e.group_id === w.ids.groupA));
  });
  test('un enseignant voit ses propres cours, pas ceux des autres', async () => {
    const e = (await teacher.get('/api/planning')).json.entries;
    assert.ok(e.length >= 1 && e.every((x: any) => x.teacher_id === w.ids.teacher));
  });
  test('la modification notifie les étudiants du groupe et l’enseignant, et garde l’historique', async () => {
    const r = await officer.patch(`/api/planning/${entry}`, slot({ room_id: w.ids.room2, starts_at: at(8), ends_at: at(10) }));
    assert.equal(r.status, 200); assert.equal(r.json.status, 'modified');
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND category = 'planning' AND title LIKE '%modifié%'", w.ids.stu1));
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND category = 'planning'", w.ids.teacher));
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND category = 'planning'", w.ids.stu3).n, 1, 'le groupe B ne reçoit que sa propre création, pas la modification du groupe A');
    const hist = (await officer.get(`/api/planning/${entry}/history`)).json;
    assert.equal(hist.length, 1); assert.ok(hist[0].change.room_id);
  });
  test('l’annulation exige un motif, notifie en priorité haute et marque le créneau', async () => {
    assert.equal((await officer.post(`/api/planning/${entry}/cancel`, { reason: '' })).status, 422);
    assert.equal((await s1.post(`/api/planning/${entry}/cancel`, { reason: 'Je veux pas' })).status, 403);
    assert.equal((await officer.post(`/api/planning/${entry}/cancel`, { reason: 'Enseignant absent' })).status, 200);
    const n = db.get<any>("SELECT priority FROM notifications WHERE user_id = ? AND title = 'Cours annulé'", w.ids.stu1);
    assert.equal(n.priority, 'high');
    const e = (await s1.get('/api/planning')).json.entries.find((x: any) => x.id === entry);
    assert.equal(e.status, 'cancelled');
  });
  test('un créneau annulé libère la salle', async () => {
    const r = await officer.post('/api/planning', slot({ starts_at: at(8), ends_at: at(10) }));
    assert.equal(r.status, 201);
  });
  test('l’export iCalendar ne contient que les séances de l’utilisateur et échappe les caractères spéciaux', async () => {
    const r = await s1.get('/api/planning/export.ics');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type') ?? '', /text\/calendar/);
    assert.match(r.text, /BEGIN:VCALENDAR/); assert.match(r.text, /SUMMARY:CM · Algorithmique/);
    assert.ok(!r.text.includes('Réseaux'), 'séance d’un autre groupe exportée');
    assert.ok(!r.text.includes('CANCELLED'));
  });
});

describe('UniPlanning — secrétariat de département', () => {
  test('un secrétariat ne gère que les groupes de son département ; la Scolarité ne gère plus le planning', async () => {
    // Un second département, avec sa filière, son groupe et sa matière
    const fac = db.get<any>('SELECT faculty_id FROM departments WHERE id = ?', w.ids.dep).faculty_id;
    const dep2 = db.run("INSERT INTO departments(faculty_id, code, name) VALUES (?, 'D2', 'Autre département')", fac).id;
    const prog = db.run("INSERT INTO programs(department_id, code, name) VALUES (?, 'DRT', 'Droit')", dep2).id;
    const year = db.get<any>('SELECT id FROM academic_years WHERE is_current = 1').id;
    const grp = db.run("INSERT INTO class_groups(program_id, level_id, academic_year_id, name) VALUES (?,?,?, 'DRT-L2 A')", prog, w.ids.l2, year).id;
    const subj = db.run("INSERT INTO subjects(code, name, program_id, level_id) VALUES ('DCIV','Droit civil',?,?)", prog, w.ids.l2).id;
    const other = slot({ subject_id: subj, group_id: grp, room_id: w.ids.room1, starts_at: at(8, 6), ends_at: at(10, 6) });

    const sec = await as(w, 'secretary');
    assert.equal((await sec.post('/api/planning', other)).status, 403, 'groupe d’un autre département');
    const refs = (await sec.get('/api/planning/refs')).json;
    assert.equal(refs.department.id, w.ids.dep);
    assert.ok(!refs.groups.some((g: any) => g.id === grp), 'les listes ne proposent que son département');

    // L'administration, elle, crée le créneau ; le secrétariat ne peut ni le modifier, ni l'annuler, ni le voir
    const admin = await as(w, 'admin', true);
    const created = await admin.post('/api/planning', other);
    assert.equal(created.status, 201);
    assert.equal((await sec.patch(`/api/planning/${created.json.id}`, { note: 'x' })).status, 403);
    assert.equal((await sec.post(`/api/planning/${created.json.id}/cancel`, { reason: 'Essai' })).status, 403);
    const list = (await sec.get(`/api/planning?from=${at(0, 5)}&to=${at(23, 7)}`)).json.entries;
    assert.ok(!list.some((e: any) => e.id === created.json.id));

    assert.equal((await (await as(w, 'officer')).post('/api/planning', slot({ starts_at: at(8, 8), ends_at: at(10, 8) }))).status, 403, 'la Scolarité n’a plus planning.manage');
  });
});
