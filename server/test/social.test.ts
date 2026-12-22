import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';

let w: World;
let s1: Client, s2: Client, s3: Client;
before(async () => { w = await boot(); s1 = await as(w, 'stu1'); s2 = await as(w, 'stu2'); s3 = await as(w, 'stu3'); });
after(() => w.close());

describe('Profil public et annuaire « Camarades »', () => {
  test('on modifie son accroche, ses compétences, ses liens ; un lien javascript: est refusé', async () => {
    const r = await s1.patch('/api/social/me', { headline: 'Dev web', skills: ['React', 'SQL', 'React'], links: { github: 'https://github.com/exemple' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.skills, ['React', 'SQL'], 'doublons retirés');
    assert.equal(r.json.links.github, 'https://github.com/exemple');
    assert.equal((await s1.patch('/api/social/me', { links: { site: 'javascript:alert(1)' } })).status, 422);
    assert.equal((await s1.patch('/api/social/me', { skills: Array.from({ length: 13 }, (_, i) => `c${i}`) })).status, 422);
  });

  test('l’annuaire ne renvoie jamais e-mail, téléphone ni matricule, et trouve par compétence', async () => {
    const r = await s2.get('/api/social/people?skill=React');
    assert.equal(r.status, 200);
    const me1 = r.json.find((p: any) => p.id === w.ids.stu1);
    assert.ok(me1, 'stu1 trouvé par sa compétence');
    for (const p of r.json) for (const k of ['email', 'phone', 'matricule', 'password_hash']) assert.equal(k in p, false, `${k} exposé`);
    const detail = await s2.get(`/api/social/people/${w.ids.stu1}`);
    assert.equal(detail.status, 200);
    for (const k of ['email', 'phone', 'matricule']) assert.equal(k in detail.json, false);
  });

  test('visibilité « filière » : visible de sa filière seulement ; « privé » : invisible ; l’administration voit tout', async () => {
    await s1.patch('/api/social/me', { profile_visibility: 'program' });
    assert.equal((await s2.get(`/api/social/people/${w.ids.stu1}`)).status, 200, 'même filière');
    assert.equal((await s3.get(`/api/social/people/${w.ids.stu1}`)).status, 404, 'autre filière');
    assert.equal((await s3.get('/api/social/people')).json.some((p: any) => p.id === w.ids.stu1), false);
    await s1.patch('/api/social/me', { profile_visibility: 'private' });
    assert.equal((await s2.get(`/api/social/people/${w.ids.stu1}`)).status, 404);
    assert.equal((await s1.get(`/api/social/people/${w.ids.stu1}`)).status, 200, 'on voit toujours son propre profil');
    const admin = await as(w, 'admin', true);
    assert.equal((await admin.get(`/api/social/people/${w.ids.stu1}`)).status, 200);
    await s1.patch('/api/social/me', { profile_visibility: 'campus' });
  });

  test('un blocage dans la messagerie masque aussi le profil, dans les deux sens', async () => {
    db.run('INSERT INTO user_blocks(blocker_id, blocked_id) VALUES (?, ?)', w.ids.stu2, w.ids.stu3);
    assert.equal((await s3.get(`/api/social/people/${w.ids.stu2}`)).status, 404);
    assert.equal((await s2.get(`/api/social/people/${w.ids.stu3}`)).status, 404);
    assert.equal((await s3.get('/api/social/people')).json.some((p: any) => p.id === w.ids.stu2), false);
    db.run('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', w.ids.stu2, w.ids.stu3);
  });

  test('sans session : 401', async () => {
    assert.equal((await w.client().get('/api/social/people')).status, 401);
  });
});

describe('Clubs et associations', () => {
  let club: number;
  test('création : le créateur devient responsable ; nom en double refusé', async () => {
    const r = await s1.post('/api/social/clubs', { name: 'Club Robotique', category: 'tech', description: 'Construire des robots ensemble, chaque jeudi soir.' });
    assert.equal(r.status, 201); club = r.json.id;
    assert.equal((await s2.post('/api/social/clubs', { name: 'club robotique', category: 'tech', description: 'Un autre club au même nom, refusé.' })).status, 409);
    const d = await s1.get(`/api/social/clubs/${club}`);
    assert.equal(d.json.my_role, 'lead'); assert.equal(d.json.can_manage, true);
  });

  test('adhésion : le responsable est notifié ; un simple membre ne peut ni modifier ni fermer le club', async () => {
    assert.equal((await s2.post(`/api/social/clubs/${club}/join`)).status, 200);
    assert.ok(db.get<any>("SELECT 1 FROM notifications WHERE user_id = ? AND category = 'community'", w.ids.stu1));
    assert.equal((await s2.patch(`/api/social/clubs/${club}`, { description: 'Description modifiée par un membre, refusée.' })).status, 403);
    assert.equal((await s2.del(`/api/social/clubs/${club}`)).status, 403);
    const list = await s2.get('/api/social/clubs?mine=1');
    assert.equal(list.json.find((c: any) => c.id === club).members, 2);
  });

  test('le dernier responsable ne peut pas partir tant qu’il reste des membres ; après passation, il peut', async () => {
    assert.equal((await s1.post(`/api/social/clubs/${club}/leave`)).status, 409);
    assert.equal((await s2.post(`/api/social/clubs/${club}/members/${w.ids.stu1}/role`, { role: 'member' })).status, 403);
    assert.equal((await s1.post(`/api/social/clubs/${club}/members/${w.ids.stu2}/role`, { role: 'lead' })).status, 200);
    assert.equal((await s1.post(`/api/social/clubs/${club}/leave`)).status, 200);
    assert.equal((await s2.get(`/api/social/clubs/${club}`)).json.my_role, 'lead');
  });

  test('le dernier membre qui part ferme le club', async () => {
    const r = await s2.post(`/api/social/clubs/${club}/leave`);
    assert.equal(r.json.archived, true);
    assert.equal((await s2.get(`/api/social/clubs/${club}`)).status, 404);
  });

  test('au plus 3 clubs actifs créés par personne', async () => {
    for (const n of ['Un', 'Deux', 'Trois']) assert.equal((await s3.post('/api/social/clubs', { name: `Club ${n}`, category: 'autre', description: 'Club de test pour vérifier le plafond.' })).status, 201);
    assert.equal((await s3.post('/api/social/clubs', { name: 'Club Quatre', category: 'autre', description: 'Club de test pour vérifier le plafond.' })).status, 429);
  });
});

describe('Fil d’un club', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const posts = async (c: Client, q = '') => (await c.get(`/api/social/clubs/${club}/posts${q}`)).json;
  const photo = async (c: Client) => (await c.upload('photo.png', PNG, 'club')).json.id as number;
  let club: number, first: number, pic: number;
  before(async () => {
    club = (await s1.post('/api/social/clubs', { name: 'Club Photo', category: 'culture', description: 'Sorties photo sur le campus et en ville.' })).json.id;
    await s2.post(`/api/social/clubs/${club}/join`);
  });

  test('un membre publie texte et photo ; tout le campus lit, les autres membres sont notifiés', async () => {
    pic = await photo(s2);
    const r = await s2.post(`/api/social/clubs/${club}/posts`, { body: 'Sortie de samedi', photos: [pic] });
    assert.equal(r.status, 201); first = r.json.id;
    const seen = await posts(s3);
    assert.deepEqual([seen.items[0].body, seen.items[0].photos, seen.items[0].can_delete], ['Sortie de samedi', [pic], false]);
    for (const k of ['email', 'phone', 'matricule']) assert.equal(k in seen.items[0], false);
    assert.equal((await s3.get(`/api/files/${pic}/preview`)).status, 200);
    assert.equal(db.get<any>('SELECT link FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu1, `club-post:${first}`).link, `/communaute/clubs/${club}?publication=${first}`);
    assert.equal(db.get<any>('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu2, `club-post:${first}`), undefined, 'pas l’auteur');
  });

  test('refusé : non-membre, publication vide, plus de 4 photos, fichier d’une autre personne ou qui n’est pas une image', async () => {
    const url = `/api/social/clubs/${club}/posts`;
    assert.equal((await s3.post(url, { body: 'Je ne suis pas membre' })).status, 403);
    assert.equal((await s1.post(url, { body: '   ' })).status, 400);
    assert.equal((await s1.post(url, { photos: [1, 2, 3, 4, 5] })).status, 422);
    assert.equal((await s1.post(url, { photos: [await photo(s2)] })).status, 400);
    assert.equal((await s1.upload('notes.txt', 'bonjour', 'club')).status, 400);
    assert.equal((await posts(s1)).items.length, 1, 'aucune publication à moitié créée');
  });

  test('une photo pas encore publiée reste privée', async () => {
    assert.equal((await s1.get(`/api/files/${await photo(s2)}/preview`)).status, 403);
  });

  test('un blocage masque la publication et sa photo, sans notifier', async () => {
    db.run('INSERT INTO user_blocks(blocker_id, blocked_id) VALUES (?, ?)', w.ids.stu2, w.ids.stu1);
    assert.equal((await posts(s1)).items.length, 0);
    assert.equal((await s1.get(`/api/files/${pic}/preview`)).status, 403);
    const id = (await s2.post(`/api/social/clubs/${club}/posts`, { body: 'Pendant le blocage' })).json.id;
    assert.equal(db.get<any>('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu1, `club-post:${id}`), undefined);
    db.run('DELETE FROM user_blocks WHERE blocker_id = ?', w.ids.stu2);
    await s2.del(`/api/social/club-posts/${id}`);
  });

  test('signalement : une fois par personne, visible en modération avec le lien vers le club', async () => {
    assert.equal((await s2.post(`/api/social/club-posts/${first}/report`, { reason: 'ma propre publication' })).status, 403);
    for (let i = 0; i < 2; i++) assert.equal((await s3.post(`/api/social/club-posts/${first}/report`, { reason: 'Photo prise sans accord' })).status, 200);
    const admin = await as(w, 'admin', true);
    const open = (await admin.get('/api/admin/moderation')).json.filter((r: any) => r.entity === 'club_post');
    assert.deepEqual(open.map((r: any) => [r.entity_id, r.club_id]), [[first, club]]);
  });

  test('suppression : ni un inconnu ni un simple membre ; un responsable oui, et la photo disparaît du stockage', async () => {
    const lead = (await s1.post(`/api/social/clubs/${club}/posts`, { body: 'Mot du responsable' })).json.id;
    assert.equal((await s3.del(`/api/social/club-posts/${first}`)).status, 403);
    assert.equal((await s2.del(`/api/social/club-posts/${lead}`)).status, 403);
    assert.equal((await s1.del(`/api/social/club-posts/${first}`)).status, 200);
    assert.equal(db.get<any>('SELECT 1 FROM files WHERE id = ?', pic), undefined);
    assert.equal(db.get<any>("SELECT status FROM reports WHERE entity = 'club_post' AND entity_id = ?", first).status, 'resolved');
    assert.ok(db.get<any>('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu2, `club-post-removed:${first}`));
  });

  test('pagination par 10, lien direct vers une publication, et plafond de 10 publications par heure', async () => {
    for (let i = 0; i < 12; i++) db.run("INSERT INTO club_posts(club_id, user_id, body, created_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z')", club, w.ids.stu2, `Ancienne ${i}`);
    const p1 = await posts(s3); const p2 = await posts(s3, `?before=${p1.items.at(-1).id}`);
    assert.deepEqual([p1.items.length, p1.more, p2.items.length, p2.more], [10, true, 3, false]);
    assert.deepEqual((await posts(s3, `?post=${p2.items[0].id}`)).items.map((p: any) => p.id), [p2.items[0].id]);
    let last = 0; for (let i = 0; i < 11; i++) last = (await s2.post(`/api/social/clubs/${club}/posts`, { body: `Rafale ${i}` })).status;
    assert.equal(last, 429);
  });

  test('club fermé : fil et photos inaccessibles ; reprendre son nom efface les anciennes publications et leurs photos', async () => {
    const f = await photo(s1);
    assert.equal((await s1.post(`/api/social/clubs/${club}/posts`, { photos: [f] })).status, 201);
    await s1.del(`/api/social/clubs/${club}`);
    assert.equal((await s3.get(`/api/social/clubs/${club}/posts`)).status, 404);
    assert.equal((await s3.get(`/api/files/${f}/preview`)).status, 403);
    assert.equal((await s2.post('/api/social/clubs', { name: 'Club Photo', category: 'culture', description: 'Le club renaît avec un nouveau responsable.' })).status, 201);
    assert.equal(db.get<any>('SELECT 1 FROM files WHERE id = ?', f), undefined);
  });
});

describe('Entraide', () => {
  let post: number;
  test('publier un besoin, le retrouver dans la liste, le fermer ; un autre étudiant ne peut pas le fermer', async () => {
    const r = await s2.post('/api/social/help', { kind: 'need', topic: 'Récursivité', details: 'Je bloque sur les tours de Hanoï.' });
    assert.equal(r.status, 201); post = r.json.id;
    const list = await s1.get('/api/social/help?kind=need');
    assert.ok(list.json.some((h: any) => h.id === post && h.first_name));
    assert.equal((await s1.post(`/api/social/help/${post}/close`)).status, 403);
    assert.equal((await s2.post(`/api/social/help/${post}/close`)).status, 200);
    assert.equal((await s1.get('/api/social/help')).json.some((h: any) => h.id === post), false, 'une annonce fermée disparaît de la liste publique');
  });

  test('le tableau de bord étudiant résume clubs et entraide', async () => {
    await s3.post('/api/social/help', { kind: 'offer', topic: 'Réseaux', details: null });
    const d = await s1.get('/api/dashboard');
    assert.equal(d.status, 200);
    assert.ok(Array.isArray(d.json.community.help));
  });

  test('suppression du compte : profil public effacé, adhésions et annonces supprimées', async () => {
    db.run("UPDATE users SET headline = 'À effacer' WHERE id = ?", w.ids.stu3);
    const own = db.get<any>('SELECT club_id FROM club_members WHERE user_id = ?', w.ids.stu3).club_id;
    const pic = (await s3.upload('p.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]), 'club')).json.id;
    assert.equal((await s3.post(`/api/social/clubs/${own}/posts`, { photos: [pic] })).status, 201);
    const r = await s3.post('/api/privacy/delete-account', { password: (await import('./helpers.ts')).PW, confirmation: 'SUPPRIMER' });
    assert.equal(r.status, 200);
    const u = db.get<any>('SELECT headline, profile_visibility FROM users WHERE id = ?', w.ids.stu3);
    assert.equal(u.headline, null); assert.equal(u.profile_visibility, 'private');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM help_posts WHERE user_id = ?', w.ids.stu3).n, 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM club_members WHERE user_id = ?', w.ids.stu3).n, 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM club_posts WHERE user_id = ?', w.ids.stu3).n, 0);
    assert.equal(db.get<any>('SELECT 1 FROM files WHERE id = ?', pic), undefined, 'photo effacée');
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM clubs WHERE created_by = ? AND archived_at IS NULL", w.ids.stu3).n, 0, 'ses clubs restés vides sont fermés');
  });
});

describe('Fil d’actualité du campus', () => {
  test('rassemble clubs et entraide récents, triés du plus récent au plus ancien, sans les annonces d’un profil masqué', async () => {
    const s4 = await as(w, 'stu2');
    const club = (await s4.post('/api/social/clubs', { name: 'Club Fil', category: 'culture', description: 'Club créé pour vérifier le fil d’actualité.' })).json.id;
    const help = (await s4.post('/api/social/help', { kind: 'offer', topic: 'Aide pour le fil', details: null })).json.id;
    const feed = (await s1.get('/api/social/feed')).json;
    assert.ok(feed.some((i: any) => i.type === 'club' && i.id === club && i.link === `/communaute/clubs/${club}`));
    assert.ok(feed.some((i: any) => i.type === 'help' && i.id === help));
    const dates = feed.map((i: any) => i.at);
    assert.deepEqual(dates, [...dates].sort().reverse(), 'trié par date décroissante');
    for (const i of feed) assert.equal(JSON.stringify(i).includes('@'), false, 'aucune adresse e-mail dans le fil');
    // Profil privé : son annonce d'entraide sort du fil des autres
    await s4.patch('/api/social/me', { profile_visibility: 'private' });
    assert.equal((await s1.get('/api/social/feed')).json.some((i: any) => i.type === 'help' && i.id === help), false);
    await s4.patch('/api/social/me', { profile_visibility: 'campus' });
  });
  test('une annonce ciblée sur une autre filière n’apparaît pas ; celle de sa filière, si', async () => {
    const officer = await as(w, 'officer');
    const other = await officer.post('/api/campus/announcements', { title: 'Réservé à la filière SIR', body: 'Message pour une autre filière uniquement.', category: 'annonce', target_program_id: w.ids.prog2 });
    const mine = await officer.post('/api/campus/announcements', { title: 'Pour la filière GL', body: 'Message pour la filière de stu1.', category: 'annonce', target_program_id: w.ids.prog });
    assert.equal(other.status, 201); assert.equal(mine.status, 201);
    const feed = (await s1.get('/api/social/feed')).json;
    assert.equal(feed.some((i: any) => i.type === 'announcement' && i.id === other.json.id), false);
    assert.ok(feed.some((i: any) => i.type === 'announcement' && i.id === mine.json.id));
  });
});
