// Copilote administrateur : l'IA ne fait que CHOISIR une clé dans une liste fermée ; rien d'autre ne peut sortir de la base.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { config } from '../src/config.ts';
import { METRICS, pickByRules } from '../src/modules/copilot.ts';

let w: World; let admin: Client, officer: Client, student: Client, teacher: Client;
let fake: http.Server; let base = '';
let call: { name: string; args: any } | null = null; let hits = 0;
before(async () => {
  w = await boot(); admin = await as(w, 'admin', true); officer = await as(w, 'officer'); student = await as(w, 'stu1'); teacher = await as(w, 'teacher');
  fake = http.createServer((req, res) => {
    req.on('data', () => {}); req.on('end', () => {
      hits++; res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: call ? [{ functionCall: call }] : [{ text: 'rien' }] }, finishReason: 'STOP' }] }));
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(fake.address() as any).port}`;
});
after(async () => { Object.assign(config.ai, { provider: 'none', apiKey: '', baseUrl: '' }); config.earlyWarning = false; fake.close(); await w.close(); });
const noAi = () => Object.assign(config.ai, { provider: 'none' });
const gemini = () => Object.assign(config.ai, { provider: 'gemini', apiKey: 'AIza-test', model: 'gemini-test', fallbackModel: '', baseUrl: base });

describe('copilote : accès et choix sans IA', () => {
  test('réservé aux administrateurs et responsables (étudiant et enseignant refusés)', async () => {
    for (const c of [student, teacher]) { assert.equal((await c.post('/api/copilot/ask', { question: 'combien de comptes' })).status, 403); assert.equal((await c.get('/api/copilot/metrics')).status, 403); }
    assert.equal((await officer.get('/api/copilot/metrics')).status, 200);
  });
  test('règles : chaque question type tombe sur le bon indicateur', () => {
    assert.equal(pickByRules('Combien de comptes par rôle ?'), 'users_by_role');
    assert.equal(pickByRules('Quels services ont des demandes en retard ?'), 'tickets_overdue_by_service');
    assert.equal(pickByRules('taux de présence par groupe'), 'attendance_by_group_30d');
    assert.equal(pickByRules('les inscriptions récentes'), 'signups_14d');
    assert.equal(pickByRules('quelle est la météo ?'), null);
  });
  test('sans IA : réponse par règles, série cohérente (mêmes longueurs, valeurs numériques)', async () => {
    noAi();
    const r = await admin.post('/api/copilot/ask', { question: 'Combien de comptes par rôle ?' });
    assert.equal(r.status, 200); assert.equal(r.json.metric, 'users_by_role'); assert.equal(r.json.decided_by, 'regles');
    assert.equal(r.json.labels.length, r.json.values.length); assert.ok(r.json.values.every((v: any) => typeof v === 'number'));
    const students = r.json.values[r.json.labels.findIndex((l: string) => /tudiant/i.test(l))];
    assert.equal(students, db.get("SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'student'").n, 'le graphique reflète la base');
  });
  test('question hors sujet : aucun indicateur inventé, liste des indicateurs proposée', async () => {
    noAi();
    const r = await admin.post('/api/copilot/ask', { question: 'Raconte-moi une blague' });
    assert.equal(r.json.metric, null); assert.ok(r.json.available.length >= 5);
  });
  test('séries sur 14 jours : jours sans activité complétés par 0', async () => {
    const r = await admin.get('/api/copilot/metric/signups_14d');
    assert.equal(r.json.labels.length, 14); assert.equal(new Set(r.json.labels).size, 14);
  });
  test('indicateur inconnu ou tentative d’injection dans la clé : 404, jamais exécuté', async () => {
    for (const k of ['nope', "users_by_role'%3B DROP TABLE users", '__proto__', 'constructor', 'toString']) assert.equal((await admin.get(`/api/copilot/metric/${k}`)).status, 404, k);
    assert.ok(db.get('SELECT COUNT(*) AS n FROM users').n > 0);
  });
  test('toutes les requêtes des indicateurs s’exécutent sans erreur sur la base réelle de test', async () => {
    for (const k of Object.keys(METRICS)) { const r = await admin.get(`/api/copilot/metric/${k}`); assert.equal(r.status, 200, k); assert.equal(r.json.labels.length, r.json.values.length, k); }
  });
});

describe('copilote avec Gemini (faux serveur : logique seulement)', () => {
  test('le choix de l’IA est utilisé quand il est valide', async () => {
    gemini(); call = { name: 'show_metric', args: { metric: 'lost_by_status' } };
    const r = await admin.post('/api/copilot/ask', { question: 'Où en sont les objets ?' });
    assert.equal(r.json.metric, 'lost_by_status'); assert.equal(r.json.decided_by, 'ia');
  });
  test('clé inventée par le modèle (ou tentative SQL) : ignorée, repli sur les règles', async () => {
    gemini(); hits = 0;
    for (const metric of ['sql: SELECT password_hash FROM users', 'users', '__proto__']) {
      call = { name: 'show_metric', args: { metric } };
      const r = await admin.post('/api/copilot/ask', { question: 'Combien de comptes par rôle ?' });
      assert.equal(r.json.decided_by, 'regles'); assert.equal(r.json.metric, 'users_by_role');
      assert.ok(!JSON.stringify(r.json).includes('password'));
    }
    assert.equal(hits, 3);
  });
  test('modèle qui répond par du texte seulement : repli sur les règles', async () => {
    gemini(); call = null;
    const r = await admin.post('/api/copilot/ask', { question: 'taux de présence' });
    assert.equal(r.json.decided_by, 'regles'); assert.equal(r.json.metric, 'attendance_by_group_30d');
  });
});

describe('repérage d’étudiants à accompagner : désactivé par défaut', () => {
  test('désactivé : 404 explicite (même pour un administrateur)', async () => {
    config.earlyWarning = false;
    assert.equal((await admin.get('/api/copilot/early-warning')).status, 404);
  });
  test('activé : droits, nouvelle authentification, raisons expliquées et trace d’audit', async () => {
    config.earlyWarning = true;
    assert.equal((await officer.get('/api/copilot/early-warning')).status, 403, 'users.manage requis');
    const r = await admin.get('/api/copilot/early-warning');
    assert.equal(r.status, 200); assert.ok(Array.isArray(r.json.students)); assert.match(r.json.note, /pas des prédictions/);
    for (const s of r.json.students) assert.ok(s.reasons.length > 0, 'chaque signalement est expliqué');
    assert.ok(db.get("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'copilot.early_warning_viewed'").n >= 1);
    config.earlyWarning = false;
  });
});
