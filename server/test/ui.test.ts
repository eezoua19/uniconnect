import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, iso, H, type World, type Client } from './helpers.ts';
import { accentProblem, contrast, mix } from '../src/lib/color.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

describe('Couleur principale : règles de contraste', () => {
  test('mesures de référence (noir/blanc = 21, identiques = 1) et mélange', () => {
    assert.equal(Math.round(contrast('#000000', '#FFFFFF')), 21);
    assert.equal(contrast('#336699', '#336699'), 1);
    assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080');
  });
  test('acceptées : la couleur d’origine et des couleurs sobres lisibles en clair comme en sombre', () => {
    for (const c of ['#0F6B63', '#1E5FA8', '#B4476A', '#2E7D4F']) assert.equal(accentProblem(c), null, c);
  });
  test('refusées avec un message clair : format invalide, trop claire (texte blanc illisible), trop sombre pour le thème sombre', () => {
    assert.match(accentProblem('rouge')!, /#RRGGBB/);
    assert.match(accentProblem('#12345')!, /#RRGGBB/);
    assert.match(accentProblem('#FFD700')!, /trop claire/i);
    assert.match(accentProblem('#10243A')!, /trop sombre/i);
    assert.match(accentProblem('#7A1F5C')!, /trop sombre/i);
  });
});

describe('Couleur principale : API', () => {
  test('publique en lecture : aucune couleur par défaut', async () => {
    const r = await w.client().get('/api/site/theme');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { accent: null, demo: false });
  });
  test('réservée au Super Administrateur ; une couleur illisible est refusée, une bonne est enregistrée, vide = retour à l’origine', async () => {
    assert.equal((await (await as(w, 'stu1')).put('/api/superadmin/settings', { 'brand.accent': '#0F6B63' })).status, 403);
    const su = await as(w, 'super', true);
    const bad = await su.put('/api/superadmin/settings', { 'brand.accent': '#FFD700' });
    assert.equal(bad.status, 422);
    assert.match(bad.json.error.message, /trop claire/i);
    assert.deepEqual((await w.client().get('/api/site/theme')).json, { accent: null, demo: false }, 'rien n’a changé après un refus');
    assert.equal((await su.put('/api/superadmin/settings', { 'brand.accent': '#1E5FA8' })).status, 200);
    assert.deepEqual((await w.client().get('/api/site/theme')).json, { accent: '#1E5FA8', demo: false });
    assert.equal((await su.put('/api/superadmin/settings', { 'brand.accent': '' })).status, 200);
    assert.deepEqual((await w.client().get('/api/site/theme')).json, { accent: null, demo: false });
  });
  test('une valeur invalide qui serait déjà en base n’est jamais servie au navigateur', async () => {
    const { db } = await import('./helpers.ts');
    db.run("INSERT INTO settings(key,value) VALUES ('brand.accent','url(javascript:alert(1))') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    assert.deepEqual((await w.client().get('/api/site/theme')).json, { accent: null, demo: false });
    db.run("DELETE FROM settings WHERE key = 'brand.accent'");
  });
});

describe('Cartes de cours : progression réelle', () => {
  let teacher: Client, s1: Client, s2: Client;
  let course: number, a1: number, a2: number;
  test('devoirs rendus et prochaine échéance sont calculés pour CHAQUE étudiant, sur ses propres dépôts', async () => {
    teacher = await as(w, 'teacher'); s1 = await as(w, 'stu1'); s2 = await as(w, 'stu2');
    course = (await teacher.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Réseaux — progression', status: 'published' })).json.id;
    const due1 = iso(24 * H), due2 = iso(72 * H);
    a1 = (await teacher.post(`/api/learn/courses/${course}/assignments`, { title: 'Devoir A', due_at: due1, max_points: 20 })).json.id;
    a2 = (await teacher.post(`/api/learn/courses/${course}/assignments`, { title: 'Devoir B', due_at: due2, max_points: 20 })).json.id;
    const row = async (c: Client) => (await c.get('/api/learn/courses')).json.find((x: any) => x.id === course);
    let r = await row(s1);
    assert.equal(r.assignment_count, 2); assert.equal(r.submitted_count, 0); assert.equal(r.next_due_at, due1);
    const up = await s1.upload('rendu.pdf', PDF, 'submission');
    assert.equal((await s1.post(`/api/learn/assignments/${a1}/submit`, { file_id: up.json.id, comment: 'ok' })).status, 201);
    r = await row(s1);
    assert.equal(r.submitted_count, 1);
    assert.equal(r.next_due_at, due2, 'la prochaine échéance saute le devoir déjà rendu');
    const other = await row(s2);
    assert.equal(other.submitted_count, 0, 'les dépôts d’un autre étudiant ne comptent pas');
    assert.equal(other.next_due_at, due1);
  });
});
