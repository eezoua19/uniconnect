import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';

// Dépôt d'un emploi du temps (PDF, image, Excel) : le navigateur lit le fichier, le serveur vérifie et publie.
// Ici : remplacement de la semaine déjà publiée d'un groupe, création des matières manquantes, références pour le rapprochement des noms.
let w: World;
let officer: Client, stu1: Client, teacher: Client;
before(async () => { w = await boot(); officer = await as(w, 'secretary'); stu1 = await as(w, 'stu1'); teacher = await as(w, 'teacher'); });
after(() => w.close());

const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const HEAD = 'date;debut;fin;type;matiere;enseignant;salle;groupe';
const row = (d: string, from: string, to: string, subject = 'ALGO', room = 'R1') => `${d};${from};${to};CM;${subject};teacher@test.ci;${room};GL-L2 A`;
const imp = (c: Client, rows: string[], dry: boolean, replace?: unknown) => c.post('/api/planning/import', { csv: [HEAD, ...rows].join('\n'), dry_run: dry, ...(replace ? { replace } : {}) });
const live = (d: string) => db.all<any>("SELECT id, status, note, starts_at FROM timetable_entries WHERE group_id = ? AND starts_at LIKE ? ORDER BY starts_at", w.ids.groupA, `${d}%`);

describe('Dépôt d’un emploi du temps : remplacer la semaine d’un groupe', () => {
  const D = () => day(20);
  const replace = () => ({ group_id: w.ids.groupA, from: day(19), to: day(22) });

  test('première publication', async () => {
    const r = await imp(officer, [row(D(), '08:00', '10:00'), row(D(), '10:30', '12:00')], false);
    assert.equal(r.status, 201); assert.equal(r.json.written, 2);
  });

  test('sans remplacement, un fichier corrigé entre en conflit avec ce qui est déjà publié', async () => {
    const r = await imp(officer, [row(D(), '08:00', '09:30')], true);
    assert.equal(r.json.errors.length, 1); assert.match(r.json.errors[0].messages.join(' '), /conflit/);
  });

  test('avec remplacement : vérification à blanc, rien n’est modifié, le nombre de créneaux remplacés est annoncé', async () => {
    const r = await imp(officer, [row(D(), '08:00', '09:30'), row(D(), '10:30', '12:00')], true, replace());
    assert.equal(r.status, 200); assert.deepEqual(r.json.errors, []);
    assert.equal(r.json.skippedExisting, 1, 'le créneau identique est conservé');
    assert.equal(r.json.creatable, 1); assert.equal(r.json.toCancel, 1);
    assert.deepEqual(live(D()).map((e) => e.status), ['scheduled', 'scheduled']);
  });

  test('publication : l’ancien créneau est annulé avec son historique, l’identique est gardé, les étudiants sont prévenus une seule fois', async () => {
    const before = db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?", w.ids.stu1).n as number;
    const r = await imp(officer, [row(D(), '08:00', '09:30'), row(D(), '10:30', '12:00')], false, replace());
    assert.equal(r.status, 201); assert.equal(r.json.written, 1);
    const e = live(D());
    assert.deepEqual(e.map((x) => [x.starts_at.slice(11, 16), x.status]), [['08:00', 'cancelled'], ['08:00', 'scheduled'], ['10:30', 'scheduled']]);
    assert.equal(e[0].note, 'Remplacé par un nouvel emploi du temps');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM timetable_changes WHERE entry_id = ?', e[0].id).n, 1);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?", w.ids.stu1).n - before, 1);
    const mine = await stu1.get(`/api/planning?from=${day(19)}T00:00:00Z&to=${day(22)}T00:00:00Z`);
    assert.equal(mine.json.entries.filter((x: any) => x.status === 'scheduled').length, 2);
  });

  test('le remplacement est refusé s’il vise un autre groupe que celui du fichier, et réservé aux gestionnaires', async () => {
    const other = await imp(officer, [row(D(), '14:00', '16:00')], true, { group_id: w.ids.groupB, from: day(19), to: day(22) });
    assert.ok(other.status === 403 || other.json.errors.length > 0);
    assert.ok([401, 403].includes((await imp(teacher, [row(D(), '14:00', '16:00')], true, replace())).status));
    assert.equal((await imp(officer, [row(D(), '14:00', '16:00')], true, { group_id: w.ids.groupA, from: 'demain', to: day(22) })).status, 422);
  });
});

describe('Dépôt d’un emploi du temps : matières et enseignants', () => {
  test('les références donnent l’e-mail des enseignants pour rapprocher les noms lus dans le fichier', async () => {
    const r = await officer.get('/api/planning/refs');
    assert.ok(r.json.teachers.every((t: any) => typeof t.email === 'string' && t.email.includes('@')));
  });

  test('crée les matières manquantes du groupe, sans jamais dupliquer une matière du même nom', async () => {
    const a = await officer.post('/api/planning/subjects', { group_id: w.ids.groupA, names: ['Devoirs et Travaux de groupe', 'algorithmique', 'Atelier de Stage'] });
    assert.equal(a.status, 201);
    const [devoirs, algo, stage] = a.json.subjects;
    assert.equal(devoirs.created, true); assert.match(devoirs.code, /^DTG-/);
    assert.equal(algo.created, false); assert.equal(algo.id, w.ids.subjA, 'Algorithmique existe déjà (casse ignorée)');
    assert.equal(stage.created, true);
    const row = db.get<any>('SELECT program_id, level_id FROM subjects WHERE id = ?', devoirs.id);
    assert.deepEqual([row.program_id, row.level_id], [db.get<any>('SELECT program_id FROM class_groups WHERE id = ?', w.ids.groupA).program_id, db.get<any>('SELECT level_id FROM class_groups WHERE id = ?', w.ids.groupA).level_id]);
    const again = await officer.post('/api/planning/subjects', { group_id: w.ids.groupA, names: ['Devoirs et Travaux de groupe'] });
    assert.equal(again.json.subjects[0].created, false); assert.equal(again.json.subjects[0].id, devoirs.id);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM subjects WHERE name = 'Devoirs et Travaux de groupe'").n, 1);
  });

  test('la matière créée est utilisable dans un import, et les codes restent uniques', async () => {
    const code = db.get<any>("SELECT code FROM subjects WHERE name = 'Atelier de Stage'").code;
    const ok = await imp(officer, [row(day(25), '08:00', '10:00', code)], true);
    assert.equal(ok.status, 200); assert.deepEqual(ok.json.errors, []);
    const clash = await officer.post('/api/planning/subjects', { group_id: w.ids.groupA, names: ['Analyse et Traitement de Données Générales'] });
    const c2 = await officer.post('/api/planning/subjects', { group_id: w.ids.groupA, names: ['Atelier Technique de Données Globales'] });
    assert.notEqual(clash.json.subjects[0].code, c2.json.subjects[0].code);
  });

  test('réservé aux gestionnaires, noms vides refusés', async () => {
    assert.ok([401, 403].includes((await stu1.post('/api/planning/subjects', { group_id: w.ids.groupA, names: ['X Y'] })).status));
    assert.equal((await officer.post('/api/planning/subjects', { group_id: w.ids.groupA, names: [] })).status, 422);
    assert.equal((await officer.post('/api/planning/subjects', { group_id: w.ids.groupA, names: [' '] })).status, 422);
  });
});
