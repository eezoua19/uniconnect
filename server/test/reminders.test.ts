import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, iso, H, type World, type Client } from './helpers.ts';
import { remindClassesAndDeadlines } from '../src/lib/reminders.ts';

let w: World;
let teacher: Client;
before(async () => { w = await boot(); teacher = await as(w, 'teacher'); });
after(() => w.close());

const notifs = (uid: number, like: string) => db.all<any>('SELECT * FROM notifications WHERE user_id = ? AND dedupe_key LIKE ?', uid, like);

describe('Rappels envoyés par le serveur', () => {
  test('cours dans 15 minutes : étudiants du groupe et enseignant prévenus une seule fois, créneaux annulés et lointains ignorés', async () => {
    const g = db.get<any>('SELECT group_id FROM users WHERE id = ?', w.ids.stu1).group_id;
    const mk = (startMs: number, status = 'scheduled') => db.run(
      "INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, kind, starts_at, ends_at, status) VALUES (?,?,?,?, 'CM', ?, ?, ?)",
      w.ids.subjA, w.ids.teacher, w.ids.room1, g, iso(startMs), iso(startMs + H), status).id;
    const soon = mk(10 * 60_000), later = mk(3 * H), cancelled = mk(5 * 60_000, 'cancelled');
    const r = remindClassesAndDeadlines();
    assert.equal(r.classes, 1);
    const mine = notifs(w.ids.stu1, `remind:slot:${soon}:%`);
    assert.equal(mine.length, 1); assert.match(mine[0].title, /dans \d+ min/); assert.equal(mine[0].link, '/planning');
    assert.equal(notifs(w.ids.teacher, `remind:slot:${soon}:%`).length, 1, 'l’enseignant aussi');
    remindClassesAndDeadlines(); remindClassesAndDeadlines();
    assert.equal(notifs(w.ids.stu1, `remind:slot:${soon}:%`).length, 1, 'jamais deux fois');
    assert.equal(notifs(w.ids.stu1, `remind:slot:${later}:%`).length + notifs(w.ids.stu1, `remind:slot:${cancelled}:%`).length, 0);
  });

  test('un cours déplacé est rappelé de nouveau', async () => {
    const e = db.get<any>("SELECT id, starts_at FROM timetable_entries WHERE status = 'scheduled' ORDER BY id LIMIT 1");
    const moved = iso(8 * 60_000);
    db.run('UPDATE timetable_entries SET starts_at = ?, ends_at = ? WHERE id = ?', moved, iso(8 * 60_000 + H), e.id);
    remindClassesAndDeadlines();
    assert.equal(notifs(w.ids.stu1, `remind:slot:${e.id}:%`).length, 2, 'ancien et nouvel horaire');
  });

  test('devoir à rendre dans moins de 2 h : seulement ceux qui n’ont rien déposé', async () => {
    const c = (await teacher.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Rappel final', status: 'published' })).json.id;
    const a = (await teacher.post(`/api/learn/courses/${c}/assignments`, { title: 'Devoir urgent', due_at: iso(H), max_points: 10 })).json.id;
    const far = (await teacher.post(`/api/learn/courses/${c}/assignments`, { title: 'Devoir lointain', due_at: iso(30 * H), max_points: 10 })).json.id;
    const r = remindClassesAndDeadlines();
    assert.ok(r.deadlines >= 1);
    assert.equal(notifs(w.ids.stu1, `remind:asg2:${a}`).length, 1);
    assert.equal(notifs(w.ids.stu1, `remind:asg2:${far}`).length, 0, 'trop tôt');
    remindClassesAndDeadlines();
    assert.equal(notifs(w.ids.stu1, `remind:asg2:${a}`).length, 1, 'une seule fois');
  });

  test('un étudiant qui a déjà rendu n’est pas relancé', async () => {
    const c = (await teacher.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Déjà rendu', status: 'published' })).json.id;
    const a = (await teacher.post(`/api/learn/courses/${c}/assignments`, { title: 'Devoir rendu', due_at: iso(H), max_points: 10 })).json.id;
    db.run("INSERT INTO files(owner_id, scope, original_name, stored_name, mime, size, sha256) VALUES (?, 'submission', 'x.pdf', 'x-stored', 'application/pdf', 1, 'abc')", w.ids.stu1);
    const f = db.get<any>('SELECT MAX(id) AS id FROM files').id;
    db.run('INSERT INTO submissions(assignment_id, student_id, file_id, submitted_at) VALUES (?,?,?,?)', a, w.ids.stu1, f, iso());
    remindClassesAndDeadlines();
    assert.equal(notifs(w.ids.stu1, `remind:asg2:${a}`).length, 0);
  });
});
