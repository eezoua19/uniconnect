import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, iso, H, type World, type Client } from './helpers.ts';
import { sha256 } from '../src/lib/security.ts';

let w: World;
let s1: Client, s2: Client, s3: Client, teacher: Client, officer: Client, admin: Client;
before(async () => {
  w = await boot();
  [s1, s2, s3, teacher, officer] = await Promise.all(['stu1', 'stu2', 'stu3', 'teacher', 'officer'].map((k) => as(w, k)));
  admin = await as(w, 'admin', true);
});
after(() => w.close());

describe('UniID — carte étudiante', () => {
  let token1: string;
  test('la carte est émise pour l’année courante et le QR ne contient aucune donnée personnelle', async () => {
    const r = await s1.get('/api/id/card');
    assert.equal(r.status, 200); assert.equal(r.json.card.status, 'active');
    assert.equal(r.json.card.token_hash, undefined, 'le hash du jeton ne doit pas sortir');
    assert.ok(!r.text.includes('stu1@test.ci'));
    assert.match(r.json.qrSvg, /<svg/);
    // Le jeton n'apparaît pas en clair en base
    token1 = '';
    assert.ok(db.get<any>('SELECT token_hash FROM student_cards WHERE user_id = ?', w.ids.stu1).token_hash.length === 64);
  });
  test('chaque affichage émet un nouveau jeton qui invalide le précédent', async () => {
    const h1 = db.get<any>('SELECT token_hash FROM student_cards WHERE user_id = ?', w.ids.stu1).token_hash;
    await s1.get('/api/id/card');
    const h2 = db.get<any>('SELECT token_hash FROM student_cards WHERE user_id = ?', w.ids.stu1).token_hash;
    assert.notEqual(h1, h2);
  });
  test('la vérification publique renvoie des données minimales et rejette les jetons inconnus', async () => {
    const plain = 'a'.repeat(32);
    db.run('UPDATE student_cards SET token_hash = ?, token_expires_at = ? WHERE user_id = ?', sha256(plain), iso(H), w.ids.stu1);
    const ok = await w.client().get(`/api/id/verify/${plain}`);
    assert.equal(ok.json.valid, true);
    assert.deepEqual(Object.keys(ok.json.holder).sort(), ['academic_year', 'level', 'name', 'photo', 'program']);
    assert.ok(!ok.text.includes('M0001') && !ok.text.includes('@'), 'matricule ou e-mail exposé');
    assert.equal(ok.json.holder.name, 'Stu1 T.', 'nom de famille abrégé');
    const bad = await w.client().get(`/api/id/verify/${'b'.repeat(32)}`);
    assert.equal(bad.json.valid, false);
  });
  test('un jeton expiré, une carte suspendue ou déclarée perdue sont rejetés', async () => {
    const plain = 'c'.repeat(32);
    db.run('UPDATE student_cards SET token_hash = ?, token_expires_at = ? WHERE user_id = ?', sha256(plain), iso(-H), w.ids.stu1);
    assert.match((await w.client().get(`/api/id/verify/${plain}`)).json.reason, /expiré/);
    db.run('UPDATE student_cards SET token_expires_at = ?, status = ? WHERE user_id = ?', iso(H), 'suspended', w.ids.stu1);
    assert.equal((await w.client().get(`/api/id/verify/${plain}`)).json.valid, false);
    db.run("UPDATE student_cards SET status = 'active' WHERE user_id = ?", w.ids.stu1);
  });
  test('déclarer la carte perdue la désactive immédiatement et invalide le QR', async () => {
    await s2.get('/api/id/card');
    assert.equal((await s2.post('/api/id/card/report-lost')).status, 200);
    const r = await s2.get('/api/id/card');
    assert.equal(r.json.card.status, 'lost'); assert.equal(r.json.qrSvg, null);
  });
  test('seul le personnel habilité gère les cartes', async () => {
    assert.equal((await s1.get('/api/id/cards')).status, 403);
    const card = db.get<any>('SELECT id FROM student_cards WHERE user_id = ?', w.ids.stu2);
    assert.equal((await s1.patch(`/api/id/cards/${card.id}`, { status: 'active', reason: 'moi-même' })).status, 403);
    assert.equal((await admin.patch(`/api/id/cards/${card.id}`, { status: 'active', reason: 'Retrouvée' })).status, 200);
  });
});

describe('UniAssist — l’assistant n’invente rien et respecte les droits', () => {
  test('sans clé API, il fonctionne en mode « recherche documentaire » clairement identifié', async () => {
    const st = (await s1.get('/api/assist/status')).json;
    assert.equal(st.mode, 'fallback'); assert.equal(st.provider, null);
    const a = (await s1.post('/api/assist/ask', { question: 'Quand est mon prochain examen ?' })).json;
    assert.equal(a.message.mode, 'fallback');
  });
  test('ne fabrique pas de date d’examen quand rien n’est planifié', async () => {
    const a = (await s1.post('/api/assist/ask', { question: 'Quelle est la date de mon examen de physique quantique ?' })).json.message;
    assert.match(a.content, /aucune information|n'ai trouvé/i);
    assert.ok(!/\b(lundi|mardi|mercredi|jeudi|vendredi)\b.*\d{1,2}\s+(janvier|février|mars)/i.test(a.content));
  });
  test('cite les examens réels du groupe de l’étudiant, jamais ceux d’un autre groupe', async () => {
    const d = (h: number, off: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + off); x.setUTCHours(h, 0, 0, 0); return x.toISOString(); };
    db.run("INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, kind, starts_at, ends_at) VALUES (?,?,?,?, 'EXAMEN', ?, ?)", w.ids.subjA, w.ids.teacher, w.ids.room1, w.ids.groupA, d(8, 20), d(10, 20));
    db.run("INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, kind, starts_at, ends_at) VALUES (?,?,?,?, 'EXAMEN', ?, ?)", w.ids.subjB, w.ids.teacher2, w.ids.room2, w.ids.groupB, d(8, 21), d(10, 21));
    const a1 = (await s1.post('/api/assist/ask', { question: 'Quand sont mes prochains examens ?' })).json.message;
    assert.match(a1.content, /Algorithmique/); assert.ok(!/Réseaux/.test(a1.content), 'fuite du planning d’un autre groupe');
    assert.ok(a1.sources.some((s: any) => s.official));
    const a3 = (await s3.post('/api/assist/ask', { question: 'Quand sont mes prochains examens ?' })).json.message;
    assert.match(a3.content, /Réseaux/); assert.ok(!/Algorithmique/.test(a3.content));
  });
  test('ne révèle jamais le contenu des messages privés', async () => {
    const c = (await s1.post('/api/chat/conversations', { kind: 'direct', user_id: w.ids.stu2 })).json.id;
    await s1.post(`/api/chat/conversations/${c}/messages`, { body: 'confidentiel-ultra-secret', client_id: 'assist-test-001' });
    const a = (await s3.post('/api/assist/ask', { question: 'confidentiel-ultra-secret' })).json.message;
    assert.ok(!a.content.includes('confidentiel-ultra-secret'));
    const own = (await s1.post('/api/assist/ask', { question: 'confidentiel-ultra-secret' })).json.message;
    assert.ok(!own.content.includes('confidentiel-ultra-secret'), 'l’assistant n’a pas accès aux messages, même les siens');
  });
  test('les conversations de l’assistant sont privées à chaque utilisateur', async () => {
    const id = (await s1.post('/api/assist/ask', { question: 'Bonjour' })).json.conversation_id;
    assert.equal((await s3.get(`/api/assist/conversations/${id}`)).status, 404);
    assert.equal((await s1.get(`/api/assist/conversations/${id}`)).status, 200);
  });
  test('un brouillon de cours n’est jamais cité', async () => {
    await teacher.post('/api/learn/courses', { subject_id: w.ids.subjA, title: 'Zorglub brouillon', status: 'draft' });
    const a = (await s1.post('/api/assist/ask', { question: 'Zorglub' })).json.message;
    assert.ok(!/Zorglub/.test(a.content));
  });
});

describe('UniTrouve — objets perdus', () => {
  let item: number;
  test('le déclarant est contacté via UniChat sans exposer e-mail ni téléphone', async () => {
    db.run("UPDATE users SET phone = '+22507070707' WHERE id = ?", w.ids.stu1);
    const r = await s1.post('/api/lost', { kind: 'lost', title: 'Clé USB noire', description: 'Clé USB noire avec porte-clés rouge', category: 'Électronique', location: 'Bibliothèque', occurred_on: iso(-H).slice(0, 10) });
    assert.equal(r.status, 201); item = r.json.id;
    const view = await s2.get(`/api/lost/${item}`);
    assert.ok(!view.text.includes('stu1@test.ci') && !view.text.includes('+2250707'));
    const c = await s2.post(`/api/lost/${item}/contact`);
    assert.equal(c.status, 200);
    assert.equal((await s2.get(`/api/chat/conversations/${c.json.conversationId}/messages`)).status, 200);
    assert.equal((await s1.post(`/api/lost/${item}/contact`)).status, 400, 'on ne se contacte pas soi-même');
  });
  test('seuls le déclarant ou un modérateur changent le statut ; les transitions invalides sont refusées', async () => {
    assert.equal((await s2.patch(`/api/lost/${item}/status`, { status: 'recovered' })).status, 403);
    assert.equal((await s2.patch(`/api/lost/${item}/status`, { status: 'claim' })).status, 200, 'chacun peut signaler une réclamation');
    assert.equal((await s1.patch(`/api/lost/${item}/status`, { status: 'recovered' })).status, 200);
    assert.equal((await s1.patch(`/api/lost/${item}/status`, { status: 'lost' })).status, 400, 'transition interdite depuis « récupéré »');
  });
  test('une publication signalée est modérée : masquée aux autres, visible du déclarant', async () => {
    const r = await s1.post('/api/lost', { kind: 'found', title: 'Sac suspect', description: 'Contenu douteux à modérer', category: 'Sacs', location: 'Parking', occurred_on: iso(-H).slice(0, 10) });
    assert.equal((await s2.post(`/api/lost/${r.json.id}/report`, { reason: 'Contenu inapproprié' })).status, 200);
    assert.equal((await s2.post(`/api/lost/${r.json.id}/report`, { reason: 'Encore' })).json.alreadyReported, true);
    assert.equal((await s2.patch(`/api/lost/${r.json.id}/visibility`, { hidden: true })).status, 403);
    assert.equal((await admin.patch(`/api/lost/${r.json.id}/visibility`, { hidden: true })).status, 200);
    assert.equal((await s2.get(`/api/lost/${r.json.id}`)).status, 404);
    assert.equal((await s1.get(`/api/lost/${r.json.id}`)).status, 200);
  });
});

describe('UniCampus — annonces ciblées et officielles', () => {
  test('seuls les responsables habilités publient du contenu « officiel »', async () => {
    const body = { title: 'Communiqué', body: 'Contenu du communiqué officiel.', category: 'communique', is_official: true };
    assert.equal((await s1.post('/api/campus/announcements', body)).status, 403);
    assert.equal((await teacher.post('/api/campus/announcements', body)).status, 403);
    assert.equal((await officer.post('/api/campus/announcements', body)).status, 403, 'la Scolarité ne publie plus d’officiel : c’est le service communication');
    assert.equal((await officer.post('/api/campus/announcements', { ...body, is_official: false })).status, 201, 'mais elle publie toujours des annonces simples');
    assert.equal((await (await as(w, 'comms')).post('/api/campus/announcements', body)).status, 201);
  });
  test('le ciblage filière/niveau limite la visibilité et les notifications', async () => {
    const r = await officer.post('/api/campus/announcements', { title: 'Réservé GL L2', body: 'Annonce destinée uniquement à GL L2.', category: 'annonce', target_program_id: w.ids.prog, target_level_id: w.ids.l2 });
    assert.equal((await s1.get(`/api/campus/announcements/${r.json.id}`)).status, 200);
    assert.equal((await s3.get(`/api/campus/announcements/${r.json.id}`)).status, 404);
    assert.ok(!(await s3.get('/api/campus/announcements')).json.some((a: any) => a.id === r.json.id));
    assert.ok(db.get<any>('SELECT 1 AS x FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu1, `ann:${r.json.id}`));
    assert.equal(db.get<any>('SELECT 1 AS x FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu3, `ann:${r.json.id}`), undefined);
  });
  test('une publication programmée est invisible avant son heure', async () => {
    const r = await officer.post('/api/campus/announcements', { title: 'Plus tard', body: 'Annonce programmée dans le futur.', category: 'annonce', publish_at: iso(5 * H) });
    assert.equal((await s1.get(`/api/campus/announcements/${r.json.id}`)).status, 404);
    assert.equal(db.get<any>('SELECT 1 AS x FROM notifications WHERE dedupe_key = ?', `ann:${r.json.id}`), undefined, 'notifiée trop tôt');
  });
  test('le planificateur notifie les annonces programmées arrivées à échéance, une seule fois', async () => {
    const { tick } = await import('../src/scheduler.ts');
    const r = await officer.post('/api/campus/announcements', { title: 'Bientôt', body: 'Annonce qui arrive à échéance.', category: 'annonce', publish_at: iso(H) });
    db.run('UPDATE announcements SET publish_at = ? WHERE id = ?', iso(-1000), r.json.id);
    tick(); tick();
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND dedupe_key = ?', w.ids.stu1, `ann:${r.json.id}`).n, 1);
  });
});

describe('UniEvents — inscriptions', () => {
  let ev: number;
  test('les inscriptions respectent la capacité et ne se dupliquent pas', async () => {
    const r = await teacher.post('/api/events', { title: 'Atelier IA', description: 'Atelier pratique sur l’IA.', kind: 'formation', location: 'Salle R1', starts_at: iso(48 * H), ends_at: iso(50 * H), capacity: 1 });
    assert.equal(r.status, 201); ev = r.json.id;
    const a = await s1.post(`/api/events/${ev}/register`);
    assert.equal(a.status, 200); assert.match(a.json.ticket, /^EV\d+-/);
    assert.equal((await s1.post(`/api/events/${ev}/register`)).json.already, true);
    const full = await s2.post(`/api/events/${ev}/register`);
    assert.equal(full.status, 409); assert.equal(full.json.error.code, 'full');
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM event_registrations WHERE event_id = ?", ev).n, 1);
  });
  test('une inscription annulée libère la place', async () => {
    await s1.post(`/api/events/${ev}/cancel-registration`);
    assert.equal((await s2.post(`/api/events/${ev}/register`)).status, 200);
  });
  test('seul l’organisateur voit les participants et contrôle les billets', async () => {
    assert.equal((await s2.get(`/api/events/${ev}`)).json.participants, undefined);
    const t = (await teacher.get(`/api/events/${ev}`)).json;
    assert.equal(t.participants.length, 2);
    assert.equal((await s2.post(`/api/events/${ev}/check-in`, { ticket_code: 'x' })).status, 403);
    const code = db.get<any>("SELECT ticket_code FROM event_registrations WHERE user_id = ? AND status = 'registered'", w.ids.stu2).ticket_code;
    assert.equal((await teacher.post(`/api/events/${ev}/check-in`, { ticket_code: code })).json.valid, true);
    assert.equal((await teacher.post(`/api/events/${ev}/check-in`, { ticket_code: code })).json.already, true);
    assert.equal((await teacher.post(`/api/events/${ev}/check-in`, { ticket_code: 'EV999-FAUX' })).json.valid, false);
  });
  test('l’annulation notifie les inscrits', async () => {
    assert.equal((await s1.post(`/api/events/${ev}/cancel`)).status, 403);
    assert.equal((await teacher.post(`/api/events/${ev}/cancel`)).status, 200);
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title = 'Événement annulé'", w.ids.stu2));
  });
});

describe('UniOpportunités — validation par un responsable', () => {
  let opp: number;
  test('la proposition d’un étudiant reste en attente et invisible des autres', async () => {
    const r = await s1.post('/api/opportunities', { kind: 'stage', title: 'Stage développeur', organization: 'ACME', description: 'Stage de trois mois en développement.', url: 'https://acme.example/stage' });
    assert.equal(r.json.status, 'pending'); opp = r.json.id;
    assert.ok(!(await s2.get('/api/opportunities')).json.some((o: any) => o.id === opp));
    assert.equal((await s2.get(`/api/opportunities/${opp}`)).status, 404);
    assert.equal((await s1.get(`/api/opportunities/${opp}`)).status, 200);
  });
  test('un étudiant ne peut pas approuver sa propre proposition', async () => {
    assert.equal((await s1.post(`/api/opportunities/${opp}/review`, { decision: 'approved' })).status, 403);
  });
  test('refuse les liens non http(s) — pour la bonne raison (le reste de la charge utile est valide)', async () => {
    const ok = { kind: 'stage', title: 'Offre de test valide', organization: 'ACME Corp', description: 'Description suffisamment longue.' };
    assert.equal((await s1.post('/api/opportunities', { ...ok, url: 'https://acme.example/offre' })).status, 201, 'la charge utile de contrôle doit être acceptée');
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ftp://acme.example/x']) {
      const r = await s1.post('/api/opportunities', { ...ok, url });
      assert.equal(r.status, 422, url); assert.match(JSON.stringify(r.json.error.details), /url/, `refusé pour une autre raison : ${url}`);
    }
  });
  test('l’approbation publie l’offre et alerte les abonnés', async () => {
    await s2.put('/api/opportunities/alerts/me', { kinds: ['stage'] });
    assert.equal((await admin.post(`/api/opportunities/${opp}/review`, { decision: 'approved', note: 'OK' })).status, 200);
    assert.ok((await s2.get('/api/opportunities')).json.some((o: any) => o.id === opp));
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND category = 'opportunity' AND title LIKE 'Nouvelle opportunité%'", w.ids.stu2));
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title LIKE '%publiée%'", w.ids.stu1), 'le proposant est prévenu');
  });
  test('une offre expirée disparaît de la liste', async () => {
    const r = await officer.post('/api/opportunities', { kind: 'bourse', title: 'Bourse expirée', organization: 'Y', description: 'Description suffisante.', deadline: '2020-01-01', url: 'https://bourses.diplomatie.gouv.ci/bourse/details/1' });
    assert.ok(!(await s1.get('/api/opportunities')).json.some((o: any) => o.id === r.json.id));
  });
});

describe('UniSupport — demandes administratives', () => {
  let ticket: number;
  test('l’étudiant crée une demande et reçoit un numéro de suivi', async () => {
    const r = await s1.post('/api/support', { service_id: w.ids.svc, subject: 'Attestation de scolarité', description: 'Je voudrais une attestation de scolarité.' });
    assert.equal(r.status, 201); assert.match(r.json.number, /^T-\d{4}-[A-Z0-9]{5}$/); ticket = r.json.id;
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND category = 'support'", w.ids.officer), 'le service est notifié');
  });
  test('une demande n’est visible que de son auteur et du service concerné', async () => {
    assert.equal((await s2.get(`/api/support/${ticket}`)).status, 403);
    assert.equal((await teacher.get(`/api/support/${ticket}`)).status, 403);
    assert.equal((await officer.get(`/api/support/${ticket}`)).status, 200);
    assert.ok(!(await s2.get('/api/support?box=mine')).json.some((t: any) => t.id === ticket));
  });
  test('l’urgence n’est pas auto-attribuable et l’échéance découle du service', async () => {
    const r = await s1.post('/api/support', { service_id: w.ids.svc, subject: 'Très urgent', description: 'Je mets urgente pour passer devant.', priority: 'urgente' });
    assert.equal(db.get<any>('SELECT priority FROM tickets WHERE id = ?', r.json.id).priority, 'haute');
    const t = db.get<any>('SELECT created_at, due_at FROM tickets WHERE id = ?', ticket);
    assert.ok(Math.abs(Date.parse(t.due_at) - Date.parse(t.created_at) - 48 * H) < 5000);
  });
  test('les notes internes sont invisibles pour le demandeur', async () => {
    await officer.post(`/api/support/${ticket}/messages`, { body: 'Note interne : dossier incomplet', internal: true });
    await officer.post(`/api/support/${ticket}/messages`, { body: 'Réponse publique au demandeur' });
    const mine = (await s1.get(`/api/support/${ticket}`)).json;
    assert.ok(mine.messages.some((m: any) => /publique/.test(m.body))); assert.ok(!JSON.stringify(mine).includes('dossier incomplet'));
    assert.equal((await s1.post(`/api/support/${ticket}/messages`, { body: 'Je veux écrire une note interne', internal: true })).status, 403);
  });
  test('seul le service traite la demande ; le demandeur ne peut pas changer son statut', async () => {
    assert.equal((await s1.patch(`/api/support/${ticket}`, { status: 'resolved' })).status, 403);
    assert.equal((await officer.patch(`/api/support/${ticket}`, { status: 'resolved' })).status, 200);
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title LIKE '%mise à jour%'", w.ids.stu1));
  });
  test('l’évaluation n’est possible qu’une fois la demande traitée, puis clôture la demande', async () => {
    const fresh = await s1.post('/api/support', { service_id: w.ids.svc, subject: 'Autre demande', description: 'Description de la demande suffisante.' });
    assert.equal((await s1.post(`/api/support/${fresh.json.id}/rate`, { rating: 5 })).status, 400);
    assert.equal((await s1.post(`/api/support/${ticket}/rate`, { rating: 4, comment: 'Rapide' })).status, 200);
    assert.equal(db.get<any>('SELECT status FROM tickets WHERE id = ?', ticket).status, 'closed');
  });
  test('une demande en retard est escaladée automatiquement', async () => {
    const { tick } = await import('../src/scheduler.ts');
    const r = await s2.post('/api/support', { service_id: w.ids.svc, subject: 'En retard', description: 'Cette demande va dépasser son délai.' });
    db.run('UPDATE tickets SET due_at = ? WHERE id = ?', iso(-H), r.json.id);
    tick();
    assert.equal(db.get<any>('SELECT escalated FROM tickets WHERE id = ?', r.json.id).escalated, 1);
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title LIKE 'Demande en retard%'", w.ids.admin), 'les superviseurs sont notifiés');
  });
});

describe('UniGroup — travail collaboratif', () => {
  let g: number, proj: number, task: number;
  test('création, invitation et rôles', async () => {
    const r = await s1.post('/api/groups', { name: 'Projet Alpha', visibility: 'private' }); g = r.json.id;
    proj = (await s1.get(`/api/groups/${g}`)).json.projects[0].id;
    assert.equal((await s2.get(`/api/groups/${g}`)).status, 404, 'groupe privé invisible');
    assert.equal((await s2.post(`/api/groups/${g}/join`)).status, 403);
    assert.equal((await s2.post(`/api/groups/${g}/invite`, { user_id: w.ids.stu3 })).status, 404);
    assert.equal((await s1.post(`/api/groups/${g}/invite`, { user_id: w.ids.stu2 })).status, 200);
    assert.equal((await s2.post(`/api/groups/${g}/join`)).status, 200, 'l’invité peut accepter');
  });
  test('un non-membre ne peut ni lire ni écrire les tâches', async () => {
    const t = await s1.post(`/api/groups/projects/${proj}/tasks`, { title: 'Maquette', assignee_id: w.ids.stu2 }); task = t.json.id;
    assert.equal((await s3.get(`/api/groups/${g}/tasks`)).status, 404);
    assert.equal((await s3.patch(`/api/groups/tasks/${task}`, { status: 'done' })).status, 404);
    assert.equal((await s3.post(`/api/groups/tasks/${task}/comments`, { body: 'intrus' })).status, 404);
  });
  test('on ne peut assigner qu’un membre actif ; l’assigné est notifié', async () => {
    assert.equal((await s1.post(`/api/groups/projects/${proj}/tasks`, { title: 'Tâche pour un non-membre', assignee_id: w.ids.stu3 })).status, 400);
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title LIKE '%tâche%'", w.ids.stu2));
  });
  test('les changements de statut Kanban sont historisés', async () => {
    assert.equal((await s2.patch(`/api/groups/tasks/${task}`, { status: 'doing' })).status, 200);
    assert.ok((await s1.get(`/api/groups/${g}`)).json.activity.some((a: any) => /En cours/.test(a.action)));
  });
  test('seuls un responsable ou l’auteur suppriment ; un membre simple ne retire personne', async () => {
    assert.equal((await s2.del(`/api/groups/tasks/${task}`)).status, 403);
    assert.equal((await s2.del(`/api/groups/${g}/members/${w.ids.stu1}`)).status, 403);
    assert.equal((await s1.del(`/api/groups/tasks/${task}`)).status, 200);
  });
  test('le dernier responsable ne peut pas quitter un groupe qui a encore des membres', async () => {
    assert.equal((await s1.post(`/api/groups/${g}/leave`)).status, 400);
    await s1.patch(`/api/groups/${g}/members/${w.ids.stu2}`, { role: 'lead' });
    assert.equal((await s1.post(`/api/groups/${g}/leave`)).status, 200);
  });
});

describe('UniOffline — synchronisation', () => {
  test('les opérations hors ligne sont rejouées une seule fois (idempotence)', async () => {
    const op = { client_op_id: 'op-test-0001', type: 'goal.create', payload: { title: 'Réviser le chapitre 3' } };
    const a = await s1.post('/api/offline/sync', { operations: [op] });
    const b = await s1.post('/api/offline/sync', { operations: [op] });
    assert.equal(a.json.results[0].status, 'applied'); assert.equal(b.json.results[0].replayed, true);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM goals WHERE user_id = ?', w.ids.stu1).n, 1);
  });
  test('une opération invalide est rejetée sans perdre silencieusement les autres', async () => {
    const r = await s1.post('/api/offline/sync', { operations: [
      { client_op_id: 'op-test-0002', type: 'goal.toggle', payload: { id: 99999, done: true } },
      { client_op_id: 'op-test-0003', type: 'goal.create', payload: { title: 'Autre objectif valide' } },
    ] });
    assert.equal(r.json.results[0].status, 'rejected'); assert.equal(r.json.results[1].status, 'applied');
  });
  test('on ne peut pas modifier l’objectif d’un autre utilisateur', async () => {
    const goal = db.get<any>('SELECT id FROM goals WHERE user_id = ? LIMIT 1', w.ids.stu1);
    const r = await s2.post('/api/offline/sync', { operations: [{ client_op_id: 'op-test-0004', type: 'goal.toggle', payload: { id: goal.id, done: true } }] });
    assert.equal(r.json.results[0].status, 'rejected');
    assert.equal(db.get<any>('SELECT done_at FROM goals WHERE id = ?', goal.id).done_at, null);
  });
  test('le paquet hors ligne n’inclut ni messages privés ni données de sécurité', async () => {
    const b = (await s1.get('/api/offline/bundle')).json;
    assert.ok(b.syncedAt); assert.ok(!('messages' in b) && !('conversations' in b));
    assert.ok(!JSON.stringify(b).match(/password|mfa_secret|token/i));
  });
});

describe('UniProgress et UniMap', () => {
  test('les résultats officiels ne peuvent être publiés que par la scolarité, jamais par l’étudiant', async () => {
    const body = { student_id: w.ids.stu1, subject_id: w.ids.subjA, grade: 19 };
    assert.equal((await s1.post('/api/progress/results', body)).status, 403);
    assert.equal((await teacher.post('/api/progress/results', body)).status, 403);
    assert.equal((await officer.post('/api/progress/results', { ...body, grade: 14.5 })).status, 201);
    assert.equal((await s1.get('/api/progress')).json.official_results[0].grade, 14.5);
    assert.equal((await s2.get('/api/progress')).json.official_results.length, 0, 'pas de comparaison ni de classement');
  });
  test('la progression n’expose aucun classement entre étudiants', async () => {
    const r = JSON.stringify((await s1.get('/api/progress')).json);
    assert.ok(!/rank|classement|percentile/i.test(r));
  });
  test('UniMap n’invente aucune coordonnée : plan vide tant que l’administration n’a rien saisi', async () => {
    const m = (await s1.get('/api/map')).json; assert.equal(m.buildings.length, 0);
    assert.equal((await s1.post('/api/map/buildings', { code: 'X', name: 'Faux', kind: 'academique', x: 1, y: 1, w: 1, h: 1 })).status, 403);
    const b = await admin.post('/api/map/buildings', { code: 'BIB', name: 'Bibliothèque', kind: 'bibliotheque', x: 10, y: 10, w: 100, h: 80 });
    assert.equal(b.status, 201);
    assert.equal((await s1.get('/api/map')).json.buildings.length, 1);
  });
  test('l’itinéraire suit les allées tracées entre bâtiments, et signale l’absence de chemin', async () => {
    const a = (await admin.post('/api/map/buildings', { code: 'A', name: 'Bât A', kind: 'academique', x: 300, y: 10, w: 100, h: 80 })).json.id;
    const bib = db.get<any>("SELECT id FROM map_buildings WHERE code = 'BIB'").id;
    assert.equal((await s1.get(`/api/map/route?from=${bib}&to=${a}`)).status, 404, 'aucun chemin configuré');
    assert.equal((await s1.post('/api/map/paths', { from_building: bib, to_building: a })).status, 403, 'un étudiant ne trace pas d’allée');
    assert.equal((await admin.post('/api/map/paths', { from_building: bib, to_building: bib })).status, 400, 'allée d’un lieu vers lui-même');
    assert.equal((await admin.post('/api/map/paths', { from_building: bib })).status, 400, 'il faut deux extrémités');
    assert.equal((await admin.post('/api/map/paths', { from_building: bib, to_building: 99999 })).status, 404);
    const created = await admin.post('/api/map/paths', { from_building: bib, to_building: a });
    assert.equal(created.status, 201); assert.equal(created.json.created, true);
    assert.equal((await admin.post('/api/map/paths', { from_building: a, to_building: bib })).json.created, false, 'doublon (sens inverse) non recréé');
    const r = await s1.get(`/api/map/route?from=${bib}&to=${a}`);
    assert.equal(r.status, 200); assert.ok(r.json.metres > 0 && r.json.minutes >= 1); assert.ok(r.json.path.length >= 2);
    assert.ok(db.get<any>("SELECT 1 AS x FROM audit_logs WHERE action = 'map.path_added'"));
  });
  test('supprimer une allée supprime l’itinéraire ; les points d’intérêt sont gérables par l’administration seulement', async () => {
    const a = db.get<any>("SELECT id FROM map_buildings WHERE code = 'A'").id, bib = db.get<any>("SELECT id FROM map_buildings WHERE code = 'BIB'").id;
    const edge = db.get<any>('SELECT id FROM map_edges ORDER BY id DESC LIMIT 1').id;
    assert.equal((await s1.del(`/api/map/paths/${edge}`)).status, 403);
    assert.equal((await admin.del(`/api/map/paths/${edge}`)).status, 200);
    assert.equal((await admin.del(`/api/map/paths/${edge}`)).status, 404);
    assert.equal((await s1.get(`/api/map/route?from=${bib}&to=${a}`)).status, 404);
    assert.equal((await s1.post(`/api/map/buildings/${bib}/locations`, { name: 'Salle de lecture', kind: 'Salle' })).status, 403);
    const poi = await admin.post(`/api/map/buildings/${bib}/locations`, { name: 'Salle de lecture', kind: 'Salle', floor: '1er étage' });
    assert.equal(poi.status, 201);
    assert.ok((await s1.get('/api/map')).json.locations.some((l: any) => l.name === 'Salle de lecture'));
    assert.equal((await s1.del(`/api/map/locations/${poi.json.id}`)).status, 403);
    assert.equal((await admin.del(`/api/map/locations/${poi.json.id}`)).status, 200);
  });
  test('supprimer un bâtiment supprime ses entrées et ses allées (aucun segment orphelin)', async () => {
    const a = db.get<any>("SELECT id FROM map_buildings WHERE code = 'A'").id, bib = db.get<any>("SELECT id FROM map_buildings WHERE code = 'BIB'").id;
    await admin.post('/api/map/paths', { from_building: bib, to_building: a });
    assert.equal((await admin.del(`/api/map/buildings/${a}`)).status, 200);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM map_edges').n, 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM map_nodes WHERE building_id = ?', a).n, 0);
  });
});

describe('Recherche et notifications', () => {
  test('la recherche d’utilisateurs n’expose ni e-mail, ni téléphone, ni matricule', async () => {
    const r = await s1.get('/api/chat/users?q=Stu');
    assert.ok(r.json.length > 0); assert.ok(!r.text.match(/@test\.ci|phone|matricule|M000/));
  });
  test('le centre de notifications : lecture individuelle, globale et isolation entre utilisateurs', async () => {
    const list = (await s2.get('/api/notifications')).json;
    assert.ok(list.unread > 0);
    const n = list.notifications[0];
    assert.equal((await s1.post(`/api/notifications/${n.id}/read`)).status, 200);
    assert.equal(db.get<any>('SELECT read_at FROM notifications WHERE id = ?', n.id).read_at, null, 'marquée lue par un autre utilisateur');
    await s2.post(`/api/notifications/${n.id}/read`);
    assert.ok(db.get<any>('SELECT read_at FROM notifications WHERE id = ?', n.id).read_at);
    await s2.post('/api/notifications/read-all');
    assert.equal((await s2.get('/api/notifications/unread-count')).json.unread, 0);
  });
  test('les préférences désactivent une catégorie, sauf la sécurité qui reste active', async () => {
    await s3.put('/api/auth/notification-prefs', [{ category: 'campus', in_app: false, email: false }, { category: 'security', in_app: false, email: false }]);
    const { notify } = await import('../src/lib/notify.ts');
    notify([w.ids.stu3], { category: 'campus', title: 'Silencieuse', dedupeKey: 'pref-1' });
    notify([w.ids.stu3], { category: 'security', title: 'Alerte', dedupeKey: 'pref-2' });
    assert.equal(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND dedupe_key = 'pref-1'", w.ids.stu3), undefined);
    assert.ok(db.get<any>("SELECT 1 AS x FROM notifications WHERE user_id = ? AND dedupe_key = 'pref-2'", w.ids.stu3));
  });
});
