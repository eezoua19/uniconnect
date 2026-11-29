import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, iso, type World, type Client } from '../test/helpers.ts';
import { getDb } from '../src/db.ts';

let w: World;
let s1: Client, teacher: Client;
before(async () => { w = await boot(); s1 = await as(w, 'stu1'); teacher = await as(w, 'teacher'); });
after(() => w.close());

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
async function timed(n: number, concurrency: number, fn: () => Promise<{ status: number }>) {
  const times: number[] = []; let i = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < n) { i++; const t = performance.now(); const r = await fn(); assert.equal(r.status, 200); times.push(performance.now() - t); }
  }));
  return { p50: pct(times, 0.5), p95: pct(times, 0.95), max: Math.max(...times), n: times.length };
}
const report = (label: string, r: { p50: number; p95: number; max: number; n: number }) =>
  console.log(`   ⏱ ${label} : ${r.n} requêtes — p50 ${r.p50.toFixed(1)} ms · p95 ${r.p95.toFixed(1)} ms · max ${r.max.toFixed(1)} ms`);


/**
 * Une latence dépend du bruit de la machine (antivirus, autres processus). Une mesure doit respecter son seuil sur AU MOINS UNE
 * tentative sur trois ; une régression durable échoue trois fois de suite, un pic isolé non. Chaque tentative est affichée.
 */
async function withinLimit(label: string, limitMs: number, run: () => ReturnType<typeof timed>) {
  let best = Infinity;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await run(); report(attempt > 1 ? `${label} (tentative ${attempt})` : label, r);
    if (r.p95 < limitMs) return r;
    best = Math.min(best, r.p95);
  }
  assert.fail(`${label} : p95 < ${limitMs} ms non respecté sur 3 tentatives (meilleur p95 = ${best.toFixed(0)} ms)`);
}

describe('Performance sous charge (SQLite WAL, un seul processus)', () => {
  before(() => {
    // Volume réaliste : 40 étudiants, 60 cours, 300 ressources, 5 000 messages, 2 000 notifications
    const d = getDb();
    d.exec('BEGIN');
    const ins = d.prepare('INSERT INTO users(email, password_hash, first_name, last_name, matricule, program_id, level_id, group_id) VALUES (?,?,?,?,?,?,?,?)');
    for (let i = 0; i < 40; i++) ins.run(`bulk${i}@test.ci`, 'x', `Bulk${i}`, 'Perf', `B${1000 + i}`, w.ids.prog, w.ids.l2, w.ids.groupA);
    const c = d.prepare("INSERT INTO courses(subject_id, teacher_id, title, description, program_id, level_id, group_id, status) VALUES (?,?,?,?,?,?,?, 'published')");
    for (let i = 0; i < 60; i++) c.run(w.ids.subjA, w.ids.teacher, `Cours de performance ${i}`, 'Description du cours de test de charge', w.ids.prog, w.ids.l2, w.ids.groupA);
    const r = d.prepare("INSERT INTO course_resources(course_id, kind, title, text_content, created_by) VALUES (?, 'cours', ?, ?, ?)");
    const first = (d.prepare('SELECT MIN(id) AS m FROM courses').get() as any).m;
    for (let i = 0; i < 300; i++) r.run(first + (i % 60), `Ressource ${i}`, `Contenu textuel de la ressource ${i} avec des mots-clés graphes arbres tri complexité`, w.ids.teacher);
    const conv = d.prepare("INSERT INTO conversations(kind, direct_key, created_by) VALUES ('direct', 'perf', ?)").run(w.ids.stu1).lastInsertRowid;
    d.prepare('INSERT INTO conversation_members(conversation_id, user_id) VALUES (?,?),(?,?)').run(conv, w.ids.stu1, conv, w.ids.stu2);
    const m = d.prepare('INSERT INTO messages(conversation_id, sender_id, body, client_id) VALUES (?,?,?,?)');
    for (let i = 0; i < 5000; i++) m.run(conv, i % 2 ? w.ids.stu1 : w.ids.stu2, `Message de test numéro ${i} sur les graphes`, `perf-${i}`);
    const n = d.prepare("INSERT INTO notifications(user_id, category, title, dedupe_key) VALUES (?, 'learn', ?, ?)");
    for (let i = 0; i < 2000; i++) n.run(w.ids.stu1, `Notification ${i}`, `perf:${i}`);
    d.exec('COMMIT');
  });

  test('tableau de bord étudiant : temps de service p95 < 40 ms (une requête à la fois)', async () => {
    await withinLimit('GET /dashboard (service unitaire)', 40, () => timed(100, 1, () => s1.get('/api/dashboard')));
  });
  test('tableau de bord étudiant : débit soutenu ≥ 60 requêtes/s avec 20 clients concurrents', async () => {
    let best = 0;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const t = performance.now();
      const r = await timed(300, 20, () => s1.get('/api/dashboard'));
      const rps = (300 / (performance.now() - t)) * 1000; best = Math.max(best, rps);
      report(attempt > 1 ? `GET /dashboard (20 clients, tentative ${attempt})` : 'GET /dashboard (20 clients)', r);
      console.log(`   ⏱ débit : ${rps.toFixed(0)} requêtes/s (serveur mono-processus ; la latence sous concurrence est surtout de la file d'attente)`);
      if (rps >= 60) return;
    }
    assert.fail(`débit < 60 req/s sur 3 tentatives (meilleur = ${best.toFixed(0)} req/s)`);
  });
  test('liste de cours avec comptage des ressources : p95 < 200 ms', async () => {
    await withinLimit('GET /learn/courses (60 cours)', 200, () => timed(100, 10, () => s1.get('/api/learn/courses')));
  });
  test('recherche globale plein texte : p95 < 250 ms', async () => {
    await withinLimit('GET /search', 250, () => timed(100, 10, () => s1.get('/api/search?q=graphes')));
  });
  test('historique de messages paginé (5 000 messages) : p95 < 250 ms', async () => {
    const id = db.get<any>("SELECT id FROM conversations WHERE direct_key = 'perf'").id;
    await withinLimit('GET /messages (page de 60)', 250, () => timed(200, 20, () => s1.get(`/api/chat/conversations/${id}/messages`)));
    assert.equal((await s1.get(`/api/chat/conversations/${id}/messages`)).json.messages.length, 60, 'pagination');
  });
  test('liste de notifications paginée : p95 < 250 ms', async () => {
    await withinLimit('GET /notifications', 250, () => timed(150, 15, () => s1.get('/api/notifications?limit=20')));
  });
  test('écritures concurrentes de messages : aucune perte, aucun doublon, aucun verrou', async () => {
    const id = db.get<any>("SELECT id FROM conversations WHERE direct_key = 'perf'").id;
    const before = db.get<any>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', id).n;
    const t = performance.now();
    const res = await Promise.all(Array.from({ length: 100 }, (_, i) => s1.post(`/api/chat/conversations/${id}/messages`, { body: `écriture ${i}`, client_id: `conc-${String(i).padStart(6, '0')}` })));
    console.log(`   ⏱ 100 écritures concurrentes en ${(performance.now() - t).toFixed(0)} ms`);
    assert.ok(res.every((r) => r.status === 201), 'une écriture a échoué');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', id).n, before + 100);
  });
  test('renvois simultanés du même message (reconnexion) : un seul enregistrement', async () => {
    const id = db.get<any>("SELECT id FROM conversations WHERE direct_key = 'perf'").id;
    const res = await Promise.all(Array.from({ length: 30 }, () => s1.post(`/api/chat/conversations/${id}/messages`, { body: 'même message', client_id: 'dup-race-0001' })));
    assert.ok(res.every((r) => [200, 201].includes(r.status)), res.map((r) => r.status).join(','));
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM messages WHERE client_id = 'dup-race-0001'").n, 1);
  });
  test('les requêtes principales utilisent un index (pas de balayage complet de la table messages)', () => {
    const plan = (sql: string, ...p: unknown[]) => (getDb().prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(p as any)) as any[]).map((r) => r.detail).join(' | ');
    assert.match(plan('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 60', 1), /USING (COVERING )?INDEX/);
    assert.match(plan('SELECT * FROM notifications WHERE user_id = ? AND read_at IS NULL', 1), /USING (COVERING )?INDEX/);
    // la liste paginée est triée par id : elle ne doit PAS passer par une table temporaire de tri
    const list = plan("SELECT id FROM notifications WHERE user_id = ? AND (? = 0 OR read_at IS NULL) AND (? = '') ORDER BY id DESC LIMIT 20 OFFSET 0", 1, 0, '');
    assert.ok(!/TEMP B-TREE/.test(list), `tri en table temporaire : ${list}`);
    assert.match(plan('SELECT * FROM timetable_entries WHERE group_id = ? AND starts_at < ?', 1, 'x'), /USING (COVERING )?INDEX/);
  });
});
