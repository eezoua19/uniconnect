import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { rotatingCode } from '../src/lib/security.ts';

let w: World;
let teacher: Client, s1: Client, s2: Client, s3: Client;
let session: number;
before(async () => { w = await boot(); teacher = await as(w, 'teacher'); s1 = await as(w, 'stu1'); s2 = await as(w, 'stu2'); s3 = await as(w, 'stu3'); });
after(() => w.close());

const dev = (n: string) => `device-${n}-0001`;
const currentCode = () => { const s = db.get<any>('SELECT * FROM attendance_sessions WHERE id = ?', session); return rotatingCode(s.secret, Math.floor(Date.now() / 1000 / s.rotation_seconds)); };

describe('UniPrésence — séance et code tournant', () => {
  test('un étudiant ne peut pas ouvrir de séance', async () => {
    assert.equal((await s1.post('/api/attendance/sessions', { subject_id: w.ids.subjA, group_id: w.ids.groupA })).status, 403);
  });
  test('l’enseignant ouvre une séance et obtient un code + QR', async () => {
    const r = await teacher.post('/api/attendance/sessions', { subject_id: w.ids.subjA, group_id: w.ids.groupA, duration_minutes: 15, rotation_seconds: 20 });
    assert.equal(r.status, 201); session = r.json.id;
    const c = await teacher.get(`/api/attendance/sessions/${session}/code`);
    assert.match(c.json.code, /^[A-Z2-9]{6}$/); assert.match(c.json.qrSvg, /<svg/);
    assert.ok(c.json.expiresIn > 0 && c.json.expiresIn <= 20);
  });
  test('le secret de la séance n’est jamais exposé', async () => {
    const r = await teacher.get(`/api/attendance/sessions/${session}`);
    assert.equal(r.json.secret, undefined);
    assert.ok(!JSON.stringify(r.json).includes(db.get<any>('SELECT secret FROM attendance_sessions WHERE id = ?', session).secret));
  });
  test('un autre enseignant ne peut ni voir, ni piloter, ni exporter la séance', async () => {
    const t2 = await as(w, 'teacher2');
    for (const u of [`/api/attendance/sessions/${session}`, `/api/attendance/sessions/${session}/code`, `/api/attendance/sessions/${session}/export.csv`]) assert.equal((await t2.get(u)).status, 403, u);
  });
});

describe('UniPrésence — validation côté serveur', () => {
  test('refuse un code faux ou périmé', async () => {
    assert.equal((await s1.post('/api/attendance/check-in', { session_id: session, code: 'AAAAAA', device_id: dev('1') })).status, 422);
    const s = db.get<any>('SELECT * FROM attendance_sessions WHERE id = ?', session);
    const old = rotatingCode(s.secret, Math.floor(Date.now() / 1000 / s.rotation_seconds) - 5);
    assert.equal((await s1.post('/api/attendance/check-in', { session_id: session, code: old, device_id: dev('1') })).status, 422);
  });
  test('un étudiant d’un autre groupe ne peut pas valider, même avec le bon code', async () => {
    const r = await s3.post('/api/attendance/check-in', { session_id: session, code: currentCode(), device_id: dev('3') });
    assert.equal(r.status, 403);
    assert.ok(db.get<any>("SELECT 1 AS x FROM audit_logs WHERE action = 'attendance.wrong_group'"));
  });
  test('valide la présence avec le bon code', async () => {
    const r = await s1.post('/api/attendance/check-in', { session_id: session, code: currentCode(), device_id: dev('1') });
    assert.equal(r.status, 201); assert.equal(r.json.status, 'present');
  });
  test('une seconde validation ne crée pas de doublon', async () => {
    const r = await s1.post('/api/attendance/check-in', { session_id: session, code: currentCode(), device_id: dev('1') });
    assert.equal(r.json.already, true);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM attendance_records WHERE session_id = ? AND student_id = ?', session, w.ids.stu1).n, 1);
  });
  test('un même appareil utilisé par deux comptes est signalé comme suspect', async () => {
    const r = await s2.post('/api/attendance/check-in', { session_id: session, code: currentCode(), device_id: dev('1') });
    assert.equal(r.status, 201);
    const rec = db.get<any>('SELECT * FROM attendance_records WHERE student_id = ?', w.ids.stu2);
    assert.equal(rec.flagged, 1); assert.match(rec.flag_reason, /appareil/i);
    assert.ok(db.get<any>("SELECT 1 AS x FROM audit_logs WHERE action = 'attendance.suspicious_device'"));
  });
  test('le code oral est exigé quand la séance le demande', async () => {
    const r = await teacher.post('/api/attendance/sessions', { subject_id: w.ids.subjA, group_id: w.ids.groupA, require_pin: true });
    const sid = r.json.id; const s = db.get<any>('SELECT * FROM attendance_sessions WHERE id = ?', sid);
    const code = rotatingCode(s.secret, Math.floor(Date.now() / 1000 / s.rotation_seconds));
    const s4 = await as(w, 'stu1');
    assert.equal((await s4.post('/api/attendance/check-in', { session_id: sid, code, device_id: dev('9'), pin: '0000' })).status, 422);
    assert.equal((await s4.post('/api/attendance/check-in', { session_id: sid, code, device_id: dev('9'), pin: s.pin })).status, 201);
  });
});

describe('UniPrésence — clôture, corrections et export', () => {
  test('la clôture marque absents les étudiants non validés', async () => {
    assert.equal((await teacher.post(`/api/attendance/sessions/${session}/close`)).status, 200);
    const rows = db.all<any>('SELECT student_id, status FROM attendance_records WHERE session_id = ?', session);
    assert.equal(rows.find((r) => r.student_id === w.ids.stu1).status, 'present');
    assert.equal(rows.length, 2, 'seuls les étudiants du groupe A sont concernés');
  });
  test('une séance close refuse les validations', async () => {
    assert.equal((await s1.post('/api/attendance/check-in', { session_id: session, code: currentCode(), device_id: dev('1') })).status, 410);
  });
  test('la correction manuelle exige une justification et reste tracée', async () => {
    const url = `/api/attendance/sessions/${session}/students/${w.ids.stu2}`;
    assert.equal((await teacher.put(url, { status: 'excused', reason: '' })).status, 422);
    assert.equal((await s1.put(url, { status: 'present', reason: 'Je me corrige' })).status, 403);
    assert.equal((await teacher.put(url, { status: 'excused', reason: 'Certificat médical' })).status, 200);
    const rec = db.get<any>('SELECT * FROM attendance_records WHERE student_id = ? AND session_id = ?', w.ids.stu2, session);
    assert.equal(rec.status, 'excused'); assert.equal(rec.correction_reason, 'Certificat médical'); assert.equal(rec.corrected_by, w.ids.teacher);
    const log = db.get<any>("SELECT details FROM audit_logs WHERE action = 'attendance.corrected' ORDER BY id DESC LIMIT 1");
    assert.match(log.details, /Certificat médical/);
  });
  test('impossible de corriger un étudiant qui n’appartient pas au groupe', async () => {
    assert.equal((await teacher.put(`/api/attendance/sessions/${session}/students/${w.ids.stu3}`, { status: 'present', reason: 'Test' })).status, 400);
  });
  test('l’export CSV contient la liste complète du groupe et aucun autre groupe', async () => {
    const r = await teacher.get(`/api/attendance/sessions/${session}/export.csv`);
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type') ?? '', /text\/csv/);
    assert.match(r.text, /Matricule;Nom/); assert.match(r.text, /M0001/); assert.ok(!r.text.includes('M0003'));
  });
  test('un prénom malveillant (formule) est neutralisé dans l’export', async () => {
    db.run("UPDATE users SET first_name = '=HYPERLINK(\"http://evil\",\"x\")', last_name = '+cmd|calc' WHERE id = ?", w.ids.stu2);
    const r = await teacher.get(`/api/attendance/sessions/${session}/export.csv`);
    assert.ok(r.text.includes(`"'=HYPERLINK(""http://evil"",""x"")"`), 'formule non neutralisée');
    assert.ok(r.text.includes(`"'+cmd|calc"`));
    assert.ok(!/;"=|;"\+/.test(r.text), 'une cellule commence encore par = ou +');
  });
  test('l’étudiant consulte son assiduité par matière', async () => {
    const r = (await s1.get('/api/attendance/me')).json;
    assert.equal(r.bySubject[0].subject, 'Algorithmique'); assert.ok(r.bySubject[0].rate >= 0);
  });
});
