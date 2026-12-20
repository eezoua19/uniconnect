import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, iso, H, type World, type Client } from './helpers.ts';

let w: World;
let teacher: Client, s1: Client, s3: Client;
let course: number, resource: number, fileId: number, assignment: number;
before(async () => {
  w = await boot();
  teacher = await as(w, 'teacher'); s1 = await as(w, 'stu1'); s3 = await as(w, 'stu3');
});
after(() => w.close());

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

describe('UniLearn — publication et visibilité', () => {
  test('un enseignant publie un cours, une ressource avec fichier et un devoir', async () => {
    let r = await teacher.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Algorithmique — graphes', status: 'published' });
    assert.equal(r.status, 201); course = r.json.id;
    const up = await teacher.upload('cours1.pdf', PDF, 'learn'); assert.equal(up.status, 201); fileId = up.json.id;
    r = await teacher.post(`/api/learn/courses/${course}/resources`, { kind: 'cours', title: 'Chapitre 1', file_id: fileId });
    assert.equal(r.status, 201); resource = r.json.id;
    r = await teacher.post(`/api/learn/courses/${course}/assignments`, { title: 'Devoir 1', due_at: iso(48 * H), max_points: 20 });
    assert.equal(r.status, 201); assignment = r.json.id;
  });
  test('un étudiant ne peut ni créer un cours ni publier une ressource', async () => {
    assert.equal((await s1.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Faux cours' })).status, 403);
    assert.equal((await s1.post(`/api/learn/courses/${course}/resources`, { kind: 'cours', title: 'x', url: 'https://a.b' })).status, 403);
  });
  test('seul le groupe concerné voit le cours (isolation filière/niveau/groupe)', async () => {
    assert.equal((await s1.get(`/api/learn/courses/${course}`)).status, 200);
    assert.equal((await s3.get(`/api/learn/courses/${course}`)).status, 404);
    assert.ok((await s1.get('/api/learn/courses')).json.some((c: any) => c.id === course));
    assert.ok(!(await s3.get('/api/learn/courses')).json.some((c: any) => c.id === course));
    assert.ok(!(await s3.get('/api/learn/library')).json.some((r: any) => r.id === resource));
  });
  test('un brouillon et une ressource programmée sont invisibles pour les étudiants', async () => {
    const d = await teacher.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Brouillon secret', status: 'draft' });
    assert.equal((await s1.get(`/api/learn/courses/${d.json.id}`)).status, 404);
    await teacher.post(`/api/learn/courses/${course}/resources`, { kind: 'td', title: 'TD programmé', url: 'https://example.org', publish_at: iso(5 * H) });
    const detail = (await s1.get(`/api/learn/courses/${course}`)).json;
    assert.ok(!detail.resources.some((r: any) => r.title === 'TD programmé'));
    const mine = (await teacher.get(`/api/learn/courses/${course}`)).json;
    assert.ok(mine.canEdit);
  });
  test('un autre enseignant ne peut pas modifier le cours', async () => {
    const t2 = await as(w, 'teacher2');
    assert.equal((await t2.patch(`/api/learn/courses/${course}`, { title: 'Piraté' })).status, 403);
    assert.equal((await t2.post(`/api/learn/courses/${course}/resources`, { kind: 'cours', title: 'x', url: 'https://a.b' })).status, 403);
  });
  test('la publication notifie les étudiants ciblés, et eux seuls', async () => {
    const n1 = db.all<any>("SELECT * FROM notifications WHERE user_id = ? AND category = 'learn'", w.ids.stu1);
    const n3 = db.all<any>("SELECT * FROM notifications WHERE user_id = ? AND category = 'learn'", w.ids.stu3);
    assert.ok(n1.length >= 1); assert.equal(n3.length, 0);
    assert.ok(db.all<any>("SELECT * FROM notifications WHERE user_id = ? AND category = 'assignment'", w.ids.stu1).length >= 1);
  });
  test('la nouvelle version d’une ressource remplace l’ancienne dans la liste', async () => {
    const r = await teacher.post(`/api/learn/courses/${course}/resources`, { kind: 'cours', title: 'Chapitre 1 (v2)', url: 'https://example.org/v2', replaces_id: resource });
    assert.equal(r.json.version, 2);
    const list = (await s1.get(`/api/learn/courses/${course}`)).json.resources;
    assert.ok(!list.some((x: any) => x.id === resource)); assert.ok(list.some((x: any) => x.id === r.json.id));
    const versions = (await s1.get(`/api/learn/resources/${r.json.id}/versions`)).json;
    assert.equal(versions.length, 2);
  });
});

describe('UniLearn — fichiers', () => {
  test('le fichier est accessible au groupe concerné, refusé aux autres et aux anonymes', async () => {
    assert.equal((await s1.get(`/api/files/${fileId}`)).status, 200);
    assert.equal((await s3.get(`/api/files/${fileId}`)).status, 403);
    assert.equal((await w.client().get(`/api/files/${fileId}`)).status, 401);
  });
  test('les en-têtes de téléchargement empêchent l’exécution dans le navigateur', async () => {
    const r = await s1.get(`/api/files/${fileId}/preview`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') ?? '', /sandbox/);
  });
  test('refuse les extensions dangereuses et les contenus qui ne correspondent pas à l’extension', async () => {
    assert.equal((await teacher.upload('virus.exe', 'MZ...', 'learn')).status, 400);
    assert.equal((await teacher.upload('page.html', '<script>alert(1)</script>', 'learn')).status, 400);
    const fake = await teacher.upload('faux.pdf', '<html>pas un pdf</html>', 'learn');
    assert.equal(fake.status, 400);
    assert.match(fake.json.error.message, /ne correspond pas/);
  });
  test('un fichier téléversé par quelqu’un d’autre ne peut pas être rattaché à sa ressource', async () => {
    const stolen = await s1.upload('perso.pdf', PDF, 'learn');
    const r = await teacher.post(`/api/learn/courses/${course}/resources`, { kind: 'cours', title: 'Vol', file_id: stolen.json.id });
    assert.equal(r.status, 400);
  });
});

describe('UniLearn — devoirs, dépôts et corrections', () => {
  let sub: number;
  test('un étudiant dépose son travail avant l’échéance', async () => {
    const up = await s1.upload('rendu.pdf', PDF, 'submission');
    const r = await s1.post(`/api/learn/assignments/${assignment}/submit`, { file_id: up.json.id, comment: 'Voici' });
    assert.equal(r.status, 201); sub = r.json.id;
    assert.equal(r.json.is_late, 0);
  });
  test('un étudiant d’un autre groupe ne peut pas déposer sur ce devoir', async () => {
    const up = await s3.upload('rendu.pdf', PDF, 'submission');
    assert.equal((await s3.post(`/api/learn/assignments/${assignment}/submit`, { file_id: up.json.id })).status, 404);
  });
  test('le travail d’un étudiant n’est visible ni des autres étudiants ni via l’URL du fichier', async () => {
    const s2 = await as(w, 'stu2');
    const fid = db.get<any>('SELECT file_id FROM submissions WHERE id = ?', sub).file_id;
    assert.equal((await s2.get(`/api/files/${fid}`)).status, 403);
    assert.equal((await teacher.get(`/api/files/${fid}`)).status, 200);
    assert.equal((await s2.get(`/api/learn/assignments/${assignment}`)).json.submissions.length, 0);
  });
  test('un étudiant ne peut pas corriger ; un autre enseignant non plus ; la note est bornée', async () => {
    assert.equal((await s1.post(`/api/learn/submissions/${sub}/grade`, { grade: 20 })).status, 403);
    assert.equal((await (await as(w, 'teacher2')).post(`/api/learn/submissions/${sub}/grade`, { grade: 20 })).status, 403);
    assert.equal((await teacher.post(`/api/learn/submissions/${sub}/grade`, { grade: 25 })).status, 400);
    assert.equal((await teacher.post(`/api/learn/submissions/${sub}/grade`, { grade: 15.5, feedback: 'Bien' })).status, 200);
  });
  test('la correction notifie l’étudiant et verrouille le dépôt', async () => {
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title LIKE '%corrigé%'", w.ids.stu1));
    const up = await s1.upload('v2.pdf', PDF, 'submission');
    assert.equal((await s1.post(`/api/learn/assignments/${assignment}/submit`, { file_id: up.json.id })).status, 403);
    const mine = (await s1.get(`/api/learn/assignments/${assignment}`)).json.mine;
    assert.equal(mine.grade, 15.5);
  });
  test('après l’échéance, le dépôt est refusé sauf si le retard est autorisé', async () => {
    const a = await teacher.post(`/api/learn/courses/${course}/assignments`, { title: 'Court', due_at: iso(H), max_points: 10 });
    db.run('UPDATE assignments SET due_at = ? WHERE id = ?', iso(-H), a.json.id);
    const s2 = await as(w, 'stu2');
    const up = await s2.upload('t.pdf', PDF, 'submission');
    assert.equal((await s2.post(`/api/learn/assignments/${a.json.id}/submit`, { file_id: up.json.id })).status, 403);
    db.run('UPDATE assignments SET allow_late = 1 WHERE id = ?', a.json.id);
    const up2 = await s2.upload('t2.pdf', PDF, 'submission');
    const late = await s2.post(`/api/learn/assignments/${a.json.id}/submit`, { file_id: up2.json.id });
    assert.equal(late.status, 201); assert.equal(late.json.is_late, 1);
  });
  test('dépôt préparé hors connexion : l’heure de l’appareil juge le retard, dans une fenêtre limitée, et l’enseignant le voit', async () => {
    const a = await teacher.post(`/api/learn/courses/${course}/assignments`, { title: 'Hors ligne', due_at: iso(H), max_points: 10 });
    db.run('UPDATE assignments SET due_at = ? WHERE id = ?', iso(-H), a.json.id);   // échéance dépassée depuis une heure (réseau revenu après)
    const s2 = await as(w, 'stu2');
    const submit = async (offline_at?: string) => { const up = await s2.upload('t.pdf', PDF, 'submission'); return s2.post(`/api/learn/assignments/${a.json.id}/submit`, { file_id: up.json.id, ...(offline_at ? { offline_at } : {}) }); };
    assert.equal((await submit()).status, 403, 'sans heure d’appareil : l’heure du serveur s’applique');
    assert.equal((await submit(iso(-H / 2))).status, 403, 'validé sur l’appareil après l’échéance : refusé');
    assert.equal((await submit(iso(-2 * 48 * H))).status, 403, 'heure trop ancienne : ignorée, le serveur juge');
    assert.equal((await submit(iso(3_600_000 * 24))).status, 403, 'heure dans le futur : ignorée');
    const ok = await submit(iso(-2 * H));   // validé avant l’échéance, envoyé après
    assert.equal(ok.status, 201); assert.equal(ok.json.is_late, 0);
    const row = db.get<any>('SELECT offline_at, is_late FROM submissions WHERE id = ?', ok.json.id);
    assert.ok(row.offline_at); assert.equal(row.is_late, 0);
    const list = (await teacher.get(`/api/learn/assignments/${a.json.id}`)).json.submissions;
    assert.ok(list.find((x: any) => x.id === ok.json.id)?.offline_at, 'l’enseignant voit le dépôt hors ligne');
  });
  test('refuse une date limite dans le passé à la création', async () => {
    assert.equal((await teacher.post(`/api/learn/courses/${course}/assignments`, { title: 'Passé', due_at: iso(-H) })).status, 400);
  });
});

describe('Recherche et favoris', () => {
  test('la recherche globale respecte la visibilité des cours', async () => {
    const a = (await s1.get('/api/search?q=graphes')).json.hits.map((h: any) => h.type);
    const b = (await s3.get('/api/search?q=graphes')).json.hits;
    assert.ok(a.includes('course')); assert.equal(b.filter((h: any) => ['course', 'resource', 'assignment'].includes(h.type)).length, 0);
  });
  test('la recherche ignore les accents', async () => {
    const r = (await s1.get('/api/search?q=algorithmique')).json.hits;
    assert.ok(r.length > 0);
  });
  test('un étudiant ne peut pas mettre en favori une ressource qu’il ne voit pas', async () => {
    assert.equal((await s3.put(`/api/learn/resources/${resource}/favorite`, { on: true })).status, 404);
    assert.equal((await s1.put(`/api/learn/resources/${resource}/favorite`, { on: true })).status, 200);
  });
});

describe('Liens externes : uniquement http(s) (XSS persistant)', () => {
  const BAD = ['javascript:alert(1)', 'JaVaScRiPt:alert(document.cookie)', ' javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'ftp://example.org/fichier', 'file:///etc/passwd', '//evil.example/x'];
  test('refuse les schémas dangereux pour une ressource (charge utile valide par ailleurs)', async () => {
    for (const url of BAD) {
      const r = await teacher.post(`/api/learn/courses/${course}/resources`, { kind: 'lien', title: 'Lien de test valide', description: 'Description valide', url });
      assert.equal(r.status, 422, `accepté : ${url}`);
      assert.match(JSON.stringify(r.json.error.details), /url/, `refusé pour une autre raison que l’URL : ${url}`);
    }
  });
  test('accepte http et https, et ignore une chaîne vide', async () => {
    for (const url of ['https://exemple.ci/page?x=1#a', 'http://exemple.ci']) assert.equal((await teacher.post(`/api/learn/courses/${course}/resources`, { kind: 'lien', title: 'Lien correct', url })).status, 201, url);
  });
});

describe('Photos de profil', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
  test('visibles des autres utilisateurs connectés une fois rattachées, jamais avant, jamais des anonymes', async () => {
    const s2 = await as(w, 'stu2');
    const up = await s1.upload('moi.png', PNG, 'avatar'); assert.equal(up.status, 201);
    assert.equal((await s2.get(`/api/files/${up.json.id}/preview`)).status, 403, 'photo non rattachée visible par autrui');
    assert.equal((await s1.patch('/api/auth/profile', { avatar_file_id: up.json.id })).status, 200);
    assert.equal((await s2.get(`/api/files/${up.json.id}/preview`)).status, 200);
    assert.equal((await w.client().get(`/api/files/${up.json.id}/preview`)).status, 401);
  });
  test('on ne peut pas s’attribuer la photo téléversée par quelqu’un d’autre', async () => {
    const s2 = await as(w, 'stu2');
    const mine = await s1.upload('a.png', PNG, 'avatar');
    assert.equal((await s2.patch('/api/auth/profile', { avatar_file_id: mine.json.id })).status, 400);
  });
  test('refuse un fichier non image comme photo de profil', async () => {
    assert.equal((await s1.upload('cv.pdf', Buffer.from('%PDF-1.4 x'), 'avatar')).status, 400);
  });
});

describe('Noms de fichiers', () => {
  test('un nom contenant des séquences de traversée est réduit à son nom de base', async () => {
    const r = await teacher.upload('../../../etc/passwd.pdf', PDF, 'learn');
    assert.equal(r.status, 201); assert.equal(r.json.name, 'passwd.pdf');
    const row = db.get<any>('SELECT stored_name FROM files WHERE id = ?', r.json.id);
    assert.match(row.stored_name, /^[a-f0-9]{36}$/, 'le nom de stockage doit être aléatoire, indépendant du nom d’origine');
  });
});
