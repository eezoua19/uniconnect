// Jeu de démonstration cohérent pour UniConnect (comptes temporaires, données réalistes).
// Réexécutable : repart d'une base propre de contenu de démo mais conserve le schéma.
import { openDb, migrate, get, run, tx, now } from '../db.ts';
import { hashPassword } from '../lib/security.ts';
import { openDirectConversation } from '../modules/chat.ts';
import { syncRbac } from './seed-helpers.ts';

// ⚠ Ce script REMPLACE tout le contenu applicatif (cours, messages, demandes…) par un jeu de démonstration.
// Il est donc interdit en production, sauf confirmation explicite.
if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force-production')) {
  console.error('❌ Refus : « seed » efface le contenu de la base et ne doit jamais être lancé en production.\n   (Si c\'est vraiment voulu : ajoutez --force-production.)');
  process.exit(1);
}

openDb();
migrate();
syncRbac();

const DEMO_PASSWORD = 'UniConnect2026!';
const iso = (d: Date) => d.toISOString();
const daysFromNow = (n: number, h = 9, m = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); d.setHours(h, m); return iso(d); };
const dateOnly = (n: number) => daysFromNow(n).slice(0, 10);

function roleId(code: string) { return get<any>('SELECT id FROM roles WHERE code = ?', code).id; }
function addRole(userId: number, code: string) { run('INSERT OR IGNORE INTO user_roles(user_id, role_id) VALUES (?,?)', userId, roleId(code)); }

const created = { users: 0 };
function user(email: string, first: string, last: string, roles: string[], extra: Record<string, any> = {}) {
  const existing = get<any>('SELECT id FROM users WHERE email = ?', email);
  if (existing) { for (const r of roles) addRole(existing.id, r); return existing.id as number; }
  const cols = ['email', 'password_hash', 'first_name', 'last_name', 'password_changed_at', 'onboarded_at', ...Object.keys(extra)];
  const vals = [email, hashPassword(DEMO_PASSWORD), first, last, now(), now(), ...Object.values(extra)];
  const r = run(`INSERT INTO users(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...vals);
  for (const role of roles) addRole(r.id, role);
  created.users++;
  return r.id;
}

console.log('Nettoyage des données de démonstration…');
tx(() => {
  // 1) Contenu qui référence les utilisateurs ou l'organisation : supprimé en premier
  // workgroups.course_id référence courses sans CASCADE : supprimé avant courses
  const contentTables = ['tournaments', 'help_posts', 'club_posts', 'club_members', 'clubs', 'task_comments', 'tasks', 'projects', 'workgroup_posts', 'workgroup_activity', 'workgroup_members', 'workgroups',
    'attendance_records', 'attendance_sessions', 'official_results', 'goals', 'submissions', 'assignments', 'course_resources', 'courses',
    'message_reactions', 'status_views', 'statuses', 'messages', 'conversation_members', 'conversations', 'user_blocks', 'ticket_events', 'ticket_messages', 'tickets', 'service_staff',
    'event_registrations', 'events', 'opportunity_alerts', 'opportunities', 'lost_item_events', 'lost_items', 'reports',
    'announcements', 'academic_calendar', 'timetable_changes', 'timetable_entries', 'map_edges', 'map_nodes', 'map_locations', 'map_buildings',
    'student_cards', 'card_verifications', 'notifications', 'notification_prefs', 'activity_log', 'favorites', 'offline_sync_records', 'mail_outbox'];
  for (const t of contentTables) run(`DELETE FROM ${t}`);
  // 2) Comptes de démonstration : supprimés avant l'organisation qu'ils référencent (group_id, program_id, …)
  // Conserve les comptes réels (ex. Super Administrateur créé via bootstrap)
  // files.owner_id n'a pas de CASCADE : un fichier déposé par un compte de démo (photo, pièce jointe) bloquerait la suppression
  run("DELETE FROM files WHERE owner_id IN (SELECT id FROM users WHERE email LIKE '%@demo.uniconnect.ci')");
  run("DELETE FROM users WHERE email LIKE '%@demo.uniconnect.ci'");
  // 2bis) Comptes réels conservés (ex. étudiant inscrit via l'interface) : on les détache de l'organisation de démonstration
  //       qui va être remplacée, sans les supprimer, sinon la contrainte de clé étrangère bloquerait tout le reseed.
  const kept = run("UPDATE users SET program_id = NULL, level_id = NULL, group_id = NULL, department_id = NULL, academic_year_id = NULL WHERE email NOT LIKE '%@demo.uniconnect.ci'").changes;
  if (kept) console.log(`   ℹ ${kept} compte(s) réel(s) conservé(s) et détaché(s) de l'organisation de démonstration (à réaffecter par l'administration).`);
  // 3) Organisation universitaire : plus aucune ligne ne la référence désormais
  const orgTables = ['subjects', 'class_groups', 'rooms', 'semesters', 'services', 'programs', 'departments', 'faculties'];
  for (const t of orgTables) run(`DELETE FROM ${t}`);
  run('DELETE FROM academic_years');
});

const seed = () => {
console.log('Organisation universitaire…');
// Année académique calculée autour de la date courante (septembre → juillet)
const today = new Date();
const startYear = today.getMonth() >= 7 ? today.getFullYear() : today.getFullYear() - 1; // rentrée en août/septembre
const label = `${startYear}-${startYear + 1}`;
const prevLabel = `${startYear - 1}-${startYear}`;
run("INSERT INTO academic_years(label, starts_on, ends_on, is_current) VALUES (?,?,?,0)", prevLabel, `${startYear - 1}-09-02`, `${startYear}-07-15`);
const year = run("INSERT INTO academic_years(label, starts_on, ends_on, is_current) VALUES (?,?,?,1)", label, `${startYear}-09-01`, `${startYear + 1}-07-15`).id;
run('INSERT INTO semesters(academic_year_id, label, starts_on, ends_on) VALUES (?,?,?,?),(?,?,?,?)', year, 'Semestre 1', `${startYear}-09-01`, `${startYear + 1}-01-31`, year, 'Semestre 2', `${startYear + 1}-02-01`, `${startYear + 1}-07-15`);
const sem1 = get<any>("SELECT id FROM semesters WHERE label = 'Semestre 1'").id;

// Structure RÉELLE de l'Université Jésuite d'Abidjan (CERAP), d'après cerap-inades.org consulté le 25/11/2026 : quatre domaines et leurs licences.
// Les cours, enseignants et étudiants ci-dessous restent des données de DÉMONSTRATION (comptes @demo.uniconnect.ci), rattachés au domaine Génie Informatique.
const domain = (code: string, name: string) => run('INSERT INTO faculties(code, name) VALUES (?,?)', code, name).id;
const dept = (f: number, code: string, name: string) => run('INSERT INTO departments(faculty_id, code, name) VALUES (?,?,?)', f, code, name).id;
const program = (d: number, code: string, name: string, description: string) => run('INSERT INTO programs(department_id, code, name, description) VALUES (?,?,?,?)', d, code, name, description).id;
const fSjpa = domain('SJPA', 'Sciences Juridiques, Politiques et de l’Administration');
const dSjpa = dept(fSjpa, 'SJPA', 'Département des Sciences Juridiques, Politiques et de l’Administration');
for (const [c, n] of [['DE', 'Droit et Éthique'], ['DPR', 'Droit Privé'], ['DPU', 'Droit Public'], ['SP', 'Sciences Politiques']]) program(dSjpa, c, n, `Licence ${n}`);
const fSeg = domain('SEG', 'Sciences Économiques et de Gestion');
const dSeg = dept(fSeg, 'SEG', 'Département des Sciences Économiques et de Gestion');
for (const [c, n] of [['FC', 'Finance et Comptabilité'], ['ECO', 'Économie'], ['MOP', 'Management des Organisations et des Projets'], ['MC', 'Marketing et Communication']]) program(dSeg, c, n, `Licence ${n}`);
const fAgro = domain('AGRO', 'Agro-Bachelor en Sciences et Ingénierie');
program(dept(fAgro, 'AGRO', 'Agro-Bachelor'), 'AGRO', 'Filières Agricoles et Agroalimentaires Durables', 'Licence Agro-Bachelor');
const fac = domain('GI', 'Génie Informatique');
const dep = dept(fac, 'GI', 'Département Génie Informatique');
const prog = program(dep, 'SIL', 'Systèmes Informatiques et Logiciels', 'Licence Systèmes Informatiques et Logiciels (en partenariat avec l’ESATIC)');
const prog2 = program(dep, 'SIRT', 'Systèmes Informatiques Réseaux et Télécommunications', 'Licence Systèmes Informatiques Réseaux et Télécommunications');
// Licence « Psychologie » : listée sur la page Licences (consultée le 16/12/2026) sans domaine de rattachement → domaine à part, à confirmer.
program(dept(domain('PSY', 'Psychologie (domaine à confirmer)'), 'PSY', 'Psychologie'), 'PSY', 'Psychologie', 'Licence Psychologie');
// Masters publiés sur cerap-inades.org (page Masters, consultée le 16/12/2026). Les sigles donnés entre parenthèses sur le site sont repris ;
// pour les autres, le code « M-… » est le nôtre (non officiel). Préfixe « M- » pour ne pas se confondre avec les licences du même nom.
const JOUR = 'Master, cours du jour';
const SOIR = 'Master, cours du soir (lundi au vendredi 18 h – 21 h, samedi 8 h – 17 h)';
for (const [c, n, d] of [
  ['M-DA', 'Droit des Affaires', JOUR], ['M-DPR', 'Droit Privé', JOUR], ['M-DPU', 'Droit Public', JOUR],
  ['M-DHAH', 'Droits de l’Homme et Action Humanitaire', SOIR], ['M-RID', 'Relations internationales et diplomatie', SOIR],
  ['M-GCP', 'Gestion des Conflits et de Paix', SOIR], ['M-SIS', 'Sécurité Internationale et Stratégie', `${SOIR}, en ligne`],
]) program(dSjpa, c, `Master ${n}`, d);
for (const [c, n, d] of [
  ['M-ES', 'Économétrie et statistique', JOUR],
  ['M-MBA', 'MBA en Entrepreneuriat et Développement Durable', 'Executive MBA E4impact, cours du jour, bi-diplômant CERAP – Université Catholique du Sacré-Cœur de Milan'],
  ['M-MOP', 'Management des Organisations et des Projets', SOIR], ['M-GRSE', 'Gouvernance et Responsabilité Sociétale des Entreprises', SOIR],
  ['M-EEDD', 'Éthique Économique et Développement Durable', SOIR], ['M-BFA', 'Finance, Banque et Assurance', SOIR],
  ['M-CCA', 'Comptabilité, Contrôle et Audit', SOIR], ['M-GTDL', 'Gestion des Territoires et Développement Local', SOIR],
]) program(dSeg, c, c === 'M-MBA' ? n : `Master ${n}`, d);
run("INSERT OR IGNORE INTO levels(code, name, ord) VALUES ('L1','Licence 1',1),('L2','Licence 2',2),('L3','Licence 3',3),('M1','Master 1',4),('M2','Master 2',5)");
const l2 = get<any>("SELECT id FROM levels WHERE code='L2'").id;
const l3 = get<any>("SELECT id FROM levels WHERE code='L3'").id;

const grpA = run('INSERT INTO class_groups(program_id, level_id, academic_year_id, name) VALUES (?,?,?,?)', prog, l2, year, 'SIL-L2 Groupe A').id;
const grpB = run('INSERT INTO class_groups(program_id, level_id, academic_year_id, name) VALUES (?,?,?,?)', prog, l3, year, 'SIL-L3 Groupe A').id;

const subjects = [
  ['SIL-ALGO2', 'Algorithmique avancée', prog, l2],
  ['SIL-WEB', 'Développement Web', prog, l2],
  ['SIL-BD', 'Bases de données', prog, l2],
  ['SIL-GENIE', 'Génie logiciel', prog, l3],
  ['SIL-SECU', 'Sécurité des applications', prog, l3],
].map(([code, name, p, lv]) => run('INSERT INTO subjects(code, name, program_id, level_id, semester, credits) VALUES (?,?,?,?,?,?)', code, name, p, lv, 'Semestre 1', 4).id);

const rooms = [
  ['AMPHI-A', 'Amphithéâtre A', 'amphi', 250], ['B-101', 'Salle B-101', 'salle', 40],
  ['B-102', 'Salle B-102', 'salle', 40], ['LAB-INFO1', 'Laboratoire Informatique 1', 'salle_info', 30],
].map(([code, name, kind, cap]) => run('INSERT INTO rooms(code, name, kind, capacity) VALUES (?,?,?,?)', code, name, kind, cap).id);

console.log('Comptes de démonstration…');
user('super.admin@demo.uniconnect.ci', 'Awa', 'Koné', ['superadmin']);
const admin = user('admin@demo.uniconnect.ci', 'Serge', 'Brou', ['admin']);
const officer = user('scolarite@demo.uniconnect.ci', 'Mariam', 'Touré', ['officer'], { department_id: dep });
const support = user('support@demo.uniconnect.ci', 'Yao', 'Kouassi', ['officer'], { department_id: dep });
// Annonces officielles : service communication. Emplois du temps : secrétariat de chaque département (ici, Génie Informatique).
const comms = user('communication@demo.uniconnect.ci', 'Nadège', 'Ehui', ['communication']);
const secretariat = user('secretariat.gi@demo.uniconnect.ci', 'Estelle', 'Amani', ['secretary'], { department_id: dep });
const teacher1 = user('prof.diarra@demo.uniconnect.ci', 'Ibrahim', 'Diarra', ['teacher'], { department_id: dep });
const teacher2 = user('prof.aka@demo.uniconnect.ci', 'Céline', 'Aka', ['teacher'], { department_id: dep });

const students: number[] = [];
const names = [['Kévin', 'N’Guessan'], ['Fatou', 'Bamba'], ['Jean', 'Koffi'], ['Aminata', 'Sangaré'], ['Patrick', 'Yao'], ['Rose', 'Gbagbo'], ['Moussa', 'Cissé'], ['Léa', 'Konan'], ['Ange', 'Adjoua'], ['Ousmane', 'Doumbia'], ['Chantal', 'Zadi'], ['Franck', 'Ouattara']];
names.forEach(([f, l], i) => {
  const grp = i < 7 ? grpA : grpB;
  const lvl = i < 7 ? l2 : l3;
  const id = user(`etudiant${i + 1}@demo.uniconnect.ci`, f, l, ['student'], {
    matricule: `SIL${startYear}${String(i + 1).padStart(3, '0')}`, program_id: prog, level_id: lvl, group_id: grp, department_id: dep, academic_year_id: year,
  });
  students.push(id);
});
const alice = students[0]; // Kévin, SIL-L2 Groupe A : étudiant principal de la démo

// Carte étudiante
for (const sid of students) {
  const u = get<any>('SELECT matricule FROM users WHERE id = ?', sid);
  run("INSERT INTO student_cards(user_id, card_number, academic_year_id, status, expires_on) VALUES (?,?,?,'active',?)", sid, `UC-${u.matricule}`, year, `${startYear + 1}-07-15`);
}

console.log('UniLearn : cours, ressources, devoirs…');
const courseMap: Record<number, number> = {};
const courseDefs = [
  [subjects[0], teacher1, grpA, 'Algorithmique avancée — Graphes et complexité'],
  [subjects[1], teacher2, grpA, 'Développement Web — Du HTML aux API REST'],
  [subjects[2], teacher1, grpA, 'Bases de données relationnelles'],
  [subjects[3], teacher1, grpB, 'Génie logiciel — Méthodes agiles et tests'],
  [subjects[4], teacher2, grpB, 'Sécurité des applications web'],
] as const;
courseDefs.forEach(([subj, teach, grp, title]) => {
  const c = run("INSERT INTO courses(subject_id, teacher_id, title, description, program_id, level_id, group_id, semester_id, status, publish_at) VALUES (?,?,?,?,?,?,?,?,'published',?)",
    subj, teach, title, 'Cours magistral et travaux dirigés. Supports, exercices et corrigés disponibles.', prog, get<any>('SELECT level_id FROM subjects WHERE id = ?', subj).level_id, grp, sem1, daysFromNow(-20)).id;
  courseMap[subj] = c;
  run("INSERT INTO course_resources(course_id, kind, title, description, text_content, created_by, publish_at) VALUES (?,?,?,?,?,?,?)",
    c, 'cours', 'Support de cours — Chapitre 1', 'Introduction et fondamentaux.', `Chapitre introductif de ${title}. Notions clés, objectifs pédagogiques et plan du semestre.`, teach, daysFromNow(-18));
  run("INSERT INTO course_resources(course_id, kind, title, description, text_content, created_by, publish_at) VALUES (?,?,?,?,?,?,?)",
    c, 'td', 'TD 1 — Exercices', 'Série d’exercices d’application.', 'Exercices dirigés : mise en pratique des notions du chapitre 1.', teach, daysFromNow(-12));
});
// Devoirs
const asg1 = run("INSERT INTO assignments(course_id, title, instructions, due_at, max_points, created_by) VALUES (?,?,?,?,?,?)",
  courseMap[subjects[1]], 'Mini-projet : page d’accueil responsive', 'Réaliser une page HTML/CSS responsive respectant la maquette fournie.', daysFromNow(3, 23, 59), 20, teacher2).id;
run("INSERT INTO assignments(course_id, title, instructions, due_at, max_points, created_by) VALUES (?,?,?,?,?,?)",
  courseMap[subjects[0]], 'Devoir : parcours de graphes', 'Implémenter BFS et DFS et analyser leur complexité.', daysFromNow(8, 23, 59), 20, teacher1);
// Un devoir déjà corrigé (données réelles de progression)
const asgPast = run("INSERT INTO assignments(course_id, title, instructions, due_at, max_points, allow_late, created_by) VALUES (?,?,?,?,?,1,?)",
  courseMap[subjects[2]], 'Modélisation entité-association', 'Concevoir le schéma d’une bibliothèque.', daysFromNow(-5, 23, 59), 20, teacher1).id;
for (const sid of students.slice(0, 5)) {
  run("INSERT INTO submissions(assignment_id, student_id, comment, status, grade, feedback, graded_by, graded_at) VALUES (?,?,?,'graded',?,?,?,?)",
    asgPast, sid, 'Travail remis.', 12 + Math.floor(Math.random() * 7), 'Bon travail, attention à la normalisation.', teacher1, daysFromNow(-2));
}
run("INSERT INTO official_results(student_id, subject_id, semester_id, grade, published_by) VALUES (?,?,?,?,?)", alice, subjects[2], sem1, 14.5, officer);

console.log('UniCampus : annonces, calendrier…');
run("INSERT INTO announcements(title, summary, body, category, is_official, pinned, author_id, publish_at) VALUES (?,?,?,'communique',1,1,?,?)",
  `Ouverture des inscriptions pédagogiques ${label}`, 'Exemple de communiqué : les inscriptions sont ouvertes jusqu’au 30 septembre.', 'Contenu de démonstration. La scolarité informe l’ensemble des étudiants de l’ouverture des inscriptions pédagogiques. Rendez-vous dans UniSupport pour toute difficulté.', comms, daysFromNow(-3));
run("INSERT INTO announcements(title, summary, body, category, is_official, author_id, publish_at, target_program_id, target_level_id) VALUES (?,?,?,'examen',1,?,?,?,?)",
  'Calendrier des examens du semestre 1', 'Exemple : les examens se tiendront du 20 au 31 janvier.', 'Contenu de démonstration, pas un calendrier réel. Le planning détaillé est consultable dans UniPlanning. Pensez à vérifier vos salles.', comms, daysFromNow(-1), prog, l2);
run("INSERT INTO announcements(title, summary, body, category, is_official, author_id, publish_at) VALUES (?,?,?,'actualite',0,?,?)",
  'Hackathon : inscriptions ouvertes', 'Exemple d’actualité étudiante.', 'Contenu de démonstration. Le club informatique organise un hackathon. Inscrivez-vous via UniEvents.', admin, daysFromNow(-2));
run("INSERT INTO academic_calendar(academic_year_id, title, kind, starts_on, ends_on, created_by) VALUES (?,?,?,?,?,?)", year, 'Examens Semestre 1', 'examen', `${startYear + 1}-01-20`, `${startYear + 1}-01-31`, officer);
run("INSERT INTO academic_calendar(academic_year_id, title, kind, starts_on, ends_on, created_by) VALUES (?,?,?,?,?,?)", year, 'Vacances de fin d’année', 'vacances', `${startYear}-12-20`, `${startYear + 1}-01-04`, officer);

console.log('UniPlanning : emploi du temps…');
const mkEntry = (subj: number, teach: number, room: number, grp: number, kind: string, day: number, h: number, dur: number) =>
  run("INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, semester_id, kind, starts_at, ends_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)",
    subj, teach, room, grp, sem1, kind, daysFromNow(day, h), daysFromNow(day, h + dur), secretariat);
mkEntry(subjects[0], teacher1, rooms[0], grpA, 'CM', 1, 8, 2);
mkEntry(subjects[1], teacher2, rooms[3], grpA, 'TP', 1, 10, 2);
mkEntry(subjects[2], teacher1, rooms[1], grpA, 'TD', 2, 14, 2);
mkEntry(subjects[1], teacher2, rooms[0], grpA, 'CM', 3, 8, 2);
mkEntry(subjects[3], teacher1, rooms[2], grpB, 'CM', 1, 14, 2);
mkEntry(subjects[4], teacher2, rooms[3], grpB, 'TP', 4, 8, 3);
mkEntry(subjects[0], teacher1, rooms[0], grpA, 'EXAMEN', 55, 8, 2);

// ── DONNÉES RÉELLES : emploi du temps L3 SIRT, semaine 13 (lundi 14 → samedi 19 décembre 2026) ──
// Source : emploi du temps officiel transmis par un étudiant de la promotion (capture du 16/12/2026).
// Rien n'est inventé : la salle n'y figure pas (salle « à préciser »), les créneaux sans enseignant
// (examens, devoirs, langue) sont rattachés à un compte non nominatif « Équipe pédagogique L3 SIRT ».
// Les comptes enseignants sont SUSPENDUS : ils servent à afficher le nom, personne ne peut s'y connecter.
// « Trait Sign » est lu comme « Traitement du signal » (abréviation du document, hypothèse à confirmer).
const grpSirt = run('INSERT INTO class_groups(program_id, level_id, academic_year_id, name) VALUES (?,?,?,?)', prog2, l3, year, 'SIRT-L3').id;
// Compte étudiant de démonstration inscrit en L3 SIRT, pour voir le vrai emploi du temps (personne fictive).
const yannick = user('etudiant13@demo.uniconnect.ci', 'Yannick', 'Kouadio', ['student'], { matricule: `SIRT${startYear}001`, program_id: prog2, level_id: l3, group_id: grpSirt, department_id: dep, academic_year_id: year });
const roomTbd = run("INSERT INTO rooms(code, name, kind, capacity) VALUES ('À préciser','Salle à préciser','salle',40)").id;
const sirtStaff = (key: string, first: string, last: string) =>
  user(`${key}@demo.uniconnect.ci`, first, last, ['teacher'], { department_id: dep, status: 'suspended' });
const tDembele = sirtStaff('sirt.dembele', 'Mme', 'Dembélé');
const tVallee = sirtStaff('sirt.vallee', 'Dr Linda', 'Vallée');
const tOuloby = sirtStaff('sirt.ouloby', 'Ing.', 'Ouloby');
const tEquipe = sirtStaff('sirt.equipe', 'Équipe pédagogique', 'L3 SIRT');
const sirtSubj = Object.fromEntries(([
  ['ANG5', 'Anglais 5'], ['TOIP', 'Introduction à la Téléphonie IP'], ['TSIG', 'Traitement du signal'], ['RMOB', 'Réseaux Mobiles'],
  ['ENTR', 'Entrepreneuriat'], ['PT4', 'Projet Tuteuré 4'], ['STAGE', 'Atelier de Stage'], ['PME', 'Journées Nationales Promotionnelles des PME'],
  ['DTG', 'Devoirs et Travaux de groupe'], ['LAEA', 'Langue et activités extra-académiques'],
] as const).map(([c, n]) => [c, run('INSERT INTO subjects(code, name, program_id, level_id, semester, credits) VALUES (?,?,?,?,?,NULL)', `SIRT-L3-${c}`, n, prog2, l3, 'Semestre 1').id]));
const sirt = (c: string, teach: number, kind: string, day: string, from: string, to: string, note: string | null = null) =>
  run("INSERT INTO timetable_entries(subject_id, teacher_id, room_id, group_id, semester_id, kind, starts_at, ends_at, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)",
    sirtSubj[c], teach, roomTbd, grpSirt, sem1, kind, `2026-12-${day}T${from}:00.000Z`, `2026-12-${day}T${to}:00.000Z`, note, secretariat); // Abidjan = UTC
sirt('PME', tDembele, 'CM', '14', '08:00', '09:50');
sirt('PME', tDembele, 'CM', '14', '10:20', '12:10');
sirt('PT4', tOuloby, 'TD', '14', '14:00', '16:00');
sirt('ANG5', tEquipe, 'EXAMEN', '15', '08:00', '09:50', '2nde session');
sirt('ENTR', tVallee, 'CM', '15', '10:20', '13:00', 'Jusqu’à 13 h — FIN du module');
sirt('DTG', tEquipe, 'TD', '15', '14:00', '16:00');
sirt('TOIP', tEquipe, 'EXAMEN', '16', '08:00', '09:50');
sirt('DTG', tEquipe, 'TD', '16', '10:20', '12:10');
sirt('LAEA', tEquipe, 'TD', '16', '14:00', '17:00');
sirt('TSIG', tEquipe, 'EXAMEN', '17', '08:00', '09:50');
sirt('STAGE', tDembele, 'TD', '17', '10:20', '12:10');
sirt('DTG', tEquipe, 'TD', '17', '14:00', '16:00');
sirt('RMOB', tEquipe, 'EXAMEN', '18', '08:00', '09:50');
sirt('STAGE', tDembele, 'TD', '18', '10:20', '12:10');
sirt('PT4', tOuloby, 'TD', '18', '14:00', '16:00');

console.log('UniChat…');
// Messages datés par rapport à maintenant (minutes dans le passé), pour une démo toujours « fraîche »
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
let seedMsg = 0;
const say = (c: number, from: number, body: string, min: number, extra: { reply?: number; status?: string } = {}) => {
  const id = run('INSERT INTO messages(conversation_id, sender_id, body, client_id, created_at, reply_to_id, status_preview) VALUES (?,?,?,?,?,?,?)',
    c, from, body, `seed-msg-${++seedMsg}`, ago(min), extra.reply ?? null, extra.status ?? null).id;
  run('UPDATE conversations SET last_message_at = ? WHERE id = ?', ago(min), c);
  return id;
};
/** Accusés : `delivered` et `read` = dernier message reçu / lu par chaque membre (par défaut : tout est lu). */
const seen = (c: number, read: number | null = null, delivered: number | null = null) => {
  const last = get<any>('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?', c).id;
  run('UPDATE conversation_members SET last_read_id = ?, last_delivered_id = ? WHERE conversation_id = ?', read ?? last, delivered ?? read ?? last, c);
};
const [, fatou, jean, aminata, patrick] = students;
const conv = openDirectConversation(alice, fatou);
const m1 = say(conv, fatou, 'Salut Kévin, tu as compris l’exercice 3 du TD d’algo ?', 95);
say(conv, alice, 'Oui ! Il faut trier d’abord, sinon la recherche dichotomique ne marche pas', 90);
const m3 = say(conv, alice, 'Je te mets ma correction ce soir', 89);
const m4 = say(conv, fatou, 'Merci beaucoup, tu me sauves 😅', 80, { reply: m3 });
run('INSERT INTO message_reactions(message_id, user_id, emoji) VALUES (?,?,?)', m4, alice, '❤️');
run('INSERT INTO message_reactions(message_id, user_id, emoji) VALUES (?,?,?)', m1, alice, '👍');
say(conv, alice, 'On révise ensemble demain à la bibliothèque ?', 12);
seen(conv);
run('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND user_id = ?', m4, conv, fatou); // reçu, pas encore lu
const promo = run("INSERT INTO conversations(kind, title, created_by) VALUES ('group', 'SIL L2 — Promo', ?)", alice).id;
for (const [i, sid] of students.slice(0, 7).entries()) run('INSERT INTO conversation_members(conversation_id, user_id, role) VALUES (?,?,?)', promo, sid, i === 0 ? 'owner' : 'member');
say(promo, jean, 'Le TP de réseaux est décalé à jeudi 14 h', 140);
say(promo, aminata, 'Merci Jean 🙏', 130);
seen(promo);
say(promo, patrick, 'Quelqu’un a les notes du cours de génie logiciel ?', 35);
say(promo, aminata, 'Je les scanne et je les poste ici', 30);
const convJean = openDirectConversation(alice, jean);
say(convJean, jean, 'Tu viens au match de foot samedi ?', 60 * 26);
say(convJean, alice, 'Ok, compte sur moi ⚽', 60 * 25);
seen(convJean);
const convAminata = openDirectConversation(alice, aminata);
say(convAminata, aminata, 'Bravo pour ta présentation 👏', 60 * 30);
seen(convAminata);
say(convAminata, aminata, 'Tu peux m’expliquer les jointures externes ?', 50, { status: 'Qui m’explique les jointures SQL ? 📚' });

// Statuts (24 h) : contacts de Kévin et camarades de promo
const status = (who: number, body: string, bg: string, min: number, audience = 'contacts') =>
  run('INSERT INTO statuses(user_id, kind, body, bg, audience, created_at, expires_at) VALUES (?,?,?,?,?,?,?)', who, 'text', body, bg, audience, ago(min), new Date(Date.now() - min * 60_000 + 24 * 3600_000).toISOString()).id;
status(fatou, 'J-3 avant les partiels 💪 Qui révise avec moi à la bibliothèque ?', 'marial', 120);
status(fatou, 'Café + algo = combo gagnant ☕', 'ambre', 45);
status(jean, 'Match SIL vs SIRT samedi 10 h au terrain du campus ⚽', 'vert', 300, 'promo');
const aminataStatus = status(aminata, 'Qui m’explique les jointures SQL ? 📚', 'violet', 400);
run('INSERT INTO status_views(status_id, viewer_id, viewed_at) VALUES (?,?,?)', aminataStatus, alice, ago(200));
const mine = status(alice, 'Fier de présenter UniConnect à la classe demain 🚀', 'nuit', 40, 'promo');
for (const [i, v] of [fatou, jean, aminata].entries()) run('INSERT INTO status_views(status_id, viewer_id, viewed_at) VALUES (?,?,?)', mine, v, ago(35 - i * 10));

console.log('UniGroup…');
const wg = run("INSERT INTO workgroups(name, description, visibility, course_id, owner_id) VALUES (?,?,?,?,?)", 'Projet Web — Équipe Phoenix', 'Mini-projet de développement web.', 'private', courseMap[subjects[1]], alice).id;
run("INSERT INTO workgroup_members(group_id, user_id, role) VALUES (?,?, 'lead')", wg, alice);
run("INSERT INTO workgroup_members(group_id, user_id, role) VALUES (?,?, 'member')", wg, students[1]);
run("INSERT INTO workgroup_members(group_id, user_id, role) VALUES (?,?, 'member')", wg, students[2]);
const proj = run('INSERT INTO projects(group_id, name, description, due_on, created_by) VALUES (?,?,?,?,?)', wg, 'Site vitrine responsive', 'Livraison en 3 sprints.', dateOnly(10), alice).id;
const taskDefs = [['Maquette Figma', 'done', alice], ['Intégration HTML/CSS', 'doing', students[1]], ['Formulaire de contact', 'todo', students[2]], ['Tests responsive', 'todo', null]];
taskDefs.forEach(([title, status, assignee], i) => run('INSERT INTO tasks(project_id, title, status, assignee_id, position, created_by) VALUES (?,?,?,?,?,?)', proj, title, status, assignee, i, alice));
run("INSERT INTO workgroup_activity(group_id, actor_id, action) VALUES (?,?, 'Groupe créé')", wg, alice);

console.log('UniMap…');
run("INSERT INTO settings(key, value) VALUES ('institution.name','Université Jésuite d’Abidjan (UJA) — CERAP'),('institution.short','UJA'),('legal.publisher','Jeune Riche'),('legal.notice','UniConnect est un projet étudiant réalisé par Jeune Riche, étudiants en informatique. Ce n’est pas un service officiel de l’Université Jésuite d’Abidjan (UJA) – CERAP, qui n’en est ni l’éditeur ni le responsable.'),('map.width','1000'),('map.height','640'),('map.configured','true'),('map.metres_per_unit','0.5'),('demo.mode','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
// Éditeur : le projet étudiant « Jeune Riche » (et non l'UJA). Les coordonnées de l'UJA restent dans le service « Secrétariat universitaire » (UniSupport),
// pas dans les informations légales : adresse, e-mail, téléphone, représentant et hébergeur de l'éditeur restent à renseigner.
run("DELETE FROM settings WHERE key IN ('legal.address','legal.email','legal.phone')");
const buildings = [
  ['BAT-A', 'Bâtiment A — Amphithéâtres', 'amphi', 120, 80, 180, 120],
  ['BAT-B', 'Bâtiment B — Salles de cours', 'academique', 400, 90, 160, 110],
  ['BIBLIO', 'Bibliothèque universitaire', 'bibliotheque', 160, 320, 200, 130],
  ['RESTO', 'Restaurant universitaire', 'restauration', 460, 340, 150, 110],
  ['ADMIN', 'Bâtiment administratif', 'administration', 700, 200, 150, 120],
] as [string, string, string, number, number, number, number][];
const buildingIds: number[] = [];
const nodeIds: number[] = [];
for (const [code, name, kind, x, y, w, h] of buildings) {
  const bId = run("INSERT INTO map_buildings(code, name, kind, x, y, w, h, verified) VALUES (?,?,?,?,?,?,?,1)", code, name, kind, x, y, w, h).id;
  buildingIds.push(bId);
  nodeIds.push(run('INSERT INTO map_nodes(x, y, building_id, label) VALUES (?,?,?,?)', x + w / 2, y + h, bId, `Entrée ${code}`).id);
}
for (let i = 0; i < nodeIds.length - 1; i++) run('INSERT OR IGNORE INTO map_edges(a, b) VALUES (?,?)', Math.min(nodeIds[i], nodeIds[i + 1]), Math.max(nodeIds[i], nodeIds[i + 1]));
run('INSERT OR IGNORE INTO map_edges(a, b) VALUES (?,?)', Math.min(nodeIds[0], nodeIds[2]), Math.max(nodeIds[0], nodeIds[2]));
run('INSERT INTO map_locations(building_id, name, kind, floor) VALUES (?,?,?,?)', buildingIds[0], 'Amphithéâtre A', 'amphi', 'RDC');
run('INSERT INTO map_locations(building_id, name, kind, floor) VALUES (?,?,?,?)', buildingIds[2], 'Salle de lecture', 'bibliotheque', '1er étage');

console.log('UniPrésence…');
const pastSession = run("INSERT INTO attendance_sessions(subject_id, group_id, teacher_id, title, secret, opens_at, closes_at, status) VALUES (?,?,?,?,?,?,?, 'closed')",
  subjects[0], grpA, teacher1, 'CM Algorithmique — séance 3', 'seedsecret', daysFromNow(-7, 8), daysFromNow(-7, 10)).id;
students.slice(0, 7).forEach((sid, i) => run("INSERT INTO attendance_records(session_id, student_id, status, method, checked_at) VALUES (?,?,?,'qr',?)", pastSession, sid, i === 6 ? 'absent' : 'present', daysFromNow(-7, 8, 5)));

console.log('UniEvents…');
const ev = run("INSERT INTO events(title, description, kind, location, starts_at, ends_at, capacity, registration_deadline, organizer_id) VALUES (?,?,?,?,?,?,?,?,?)",
  'Hackathon 2026', 'Événement de démonstration. Un week-end pour concevoir une innovation numérique en équipe. Mentors, lots à gagner et networking.', 'concours', 'Amphithéâtre A', daysFromNow(14, 9), daysFromNow(15, 18), 100, daysFromNow(12, 23, 59), admin).id;
run("INSERT INTO events(title, description, kind, location, starts_at, ends_at, organizer_id) VALUES (?,?,?,?,?,?,?)",
  'Conférence : carrières en cybersécurité', 'Événement de démonstration. Rencontre avec des professionnels du secteur.', 'conference', 'Amphithéâtre A', daysFromNow(6, 14), daysFromNow(6, 16), teacher2);
run("INSERT INTO event_registrations(event_id, user_id, ticket_code) VALUES (?,?,?)", ev, alice, `EV${ev}-DEMO01`);

console.log('UniOpportunités : offres réelles relevées sur les sites officiels…');
// Offres RÉELLES relevées le 16/12/2026 sur le portail des bourses du ministère des Affaires étrangères
// (bourses.diplomatie.gouv.ci). Chaque offre garde son lien et sa source ; elle disparaît seule après sa date limite.
// Aucune offre n'est inventée : les stages se relèvent sur emploi.ci / l'AEJ et s'ajoutent par import CSV (Scolarité).
const VERIFIED_AT = '2026-12-16T12:00:00.000Z';
const MAE = 'Portail des bourses — ministère des Affaires étrangères';
const realOpportunities: { kind: string; title: string; organization: string; description: string; eligibility: string | null; location: string | null; deadline: string; url: string; source: string; status: 'approved' | 'pending' }[] = [
  { kind: 'bourse', title: 'Bourses d’études en Chine : Licence, Master et Doctorat', organization: 'Gouvernement de la République populaire de Chine',
    description: 'Offre publiée par le ministère des Affaires étrangères de Côte d’Ivoire (candidatures du 07/12/2026 au 31/12/2026).\nLa candidature se fait en ligne sur campuschina.org, après connexion au portail des bourses du ministère. Le communiqué officiel (PDF) est téléchargeable sur la page de l’offre.',
    eligibility: 'Niveaux : Licence, Master, Doctorat. Conditions détaillées dans le communiqué officiel.', location: 'Chine', deadline: '2026-12-31',
    url: 'https://bourses.diplomatie.gouv.ci/bourse/details/293', source: MAE, status: 'approved' },
  { kind: 'bourse', title: 'Bourses d’études en Chine : Master et Doctorat', organization: 'Gouvernement de la République populaire de Chine',
    description: 'Offre publiée par le ministère des Affaires étrangères de Côte d’Ivoire (candidatures du 23/11/2026 au 24/12/2026).\nCandidature en ligne sur campuschina.org, après connexion au portail des bourses du ministère.',
    eligibility: 'Niveaux : Master, Doctorat. Conditions détaillées dans le communiqué officiel.', location: 'Chine', deadline: '2026-12-24',
    url: 'https://bourses.diplomatie.gouv.ci/bourse/details/291', source: MAE, status: 'approved' },
  { kind: 'bourse', title: 'Bourses d’études à Maurice', organization: 'Gouvernement de la République de Maurice',
    description: 'Bourses du gouvernement mauricien annoncées par le ministère des Affaires étrangères le 03/12/2026.\nCandidature en ligne sur le site de l’enseignement supérieur mauricien (tertiaryeducation.govmu.org, programme MASS), après connexion au portail des bourses du ministère.',
    eligibility: 'Conditions détaillées dans le communiqué officiel (PDF sur la page de l’offre).', location: 'Maurice', deadline: '2027-02-22',
    url: 'https://bourses.diplomatie.gouv.ci/bourse/details/292', source: MAE, status: 'approved' },
  { kind: 'bourse', title: 'Bourses d’études au Brésil', organization: 'Gouvernement de la République fédérative du Brésil',
    description: 'Offre publiée par le ministère des Affaires étrangères de Côte d’Ivoire (candidatures du 30/10/2026 au 31/12/2026).\nLe lien de candidature renvoie au CNPq, le conseil national de la recherche du Brésil.',
    eligibility: 'Conditions détaillées dans le communiqué officiel (PDF sur la page de l’offre).', location: 'Brésil', deadline: '2026-12-31',
    url: 'https://bourses.diplomatie.gouv.ci/bourse/details/287', source: MAE, status: 'approved' },
  { kind: 'bourse', title: 'Bourses d’études en Algérie (30 places)', organization: 'Gouvernement de la République algérienne',
    description: 'Offre publiée par le ministère des Affaires étrangères de Côte d’Ivoire (candidatures du 16/09/2026 au 31/12/2026).\nCandidature en ligne sur le portail ET dépôt physique du dossier au service des bourses du ministère.',
    eligibility: '30 places. Conditions détaillées dans le communiqué officiel.', location: 'Algérie', deadline: '2026-12-31',
    url: 'https://bourses.diplomatie.gouv.ci/bourse/details/281', source: MAE, status: 'approved' },
  // Concours : calendrier rapporté par la presse, communiqué officiel de la DECO pas encore trouvé → reste « à valider » par la Scolarité.
  { kind: 'concours', title: 'Concours d’entrée dans les CAFOP (instituteurs adjoints), session 2027', organization: 'Ministère de l’Éducation nationale — Direction des examens et concours (DECO)',
    description: 'Préinscriptions annoncées en décembre 2026 sur la plateforme ePEDAGO de la DECO, épreuves écrites prévues le samedi 24 avril 2027.\nÀ VÉRIFIER : la presse donne des dates de clôture différentes (15 ou 19 février 2027). Confirmer sur le communiqué officiel de la DECO avant de publier.',
    eligibility: 'Nationalité ivoirienne, 18 à 38 ans, BEPC ou équivalent (selon la session précédente).', location: 'Côte d’Ivoire', deadline: '2027-02-15',
    url: 'https://www.men-deco.org/', source: 'Direction des examens et concours (DECO)', status: 'pending' },
];
for (const o of realOpportunities) {
  const approved = o.status === 'approved';
  run(`INSERT INTO opportunities(kind, title, organization, description, eligibility, location, deadline, url, source, status, submitted_by, reviewed_by, reviewed_at, verified_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    o.kind, o.title, o.organization, o.description, o.eligibility, o.location, o.deadline, o.url, o.source, o.status, officer,
    approved ? officer : null, approved ? VERIFIED_AT : null, approved ? VERIFIED_AT : null);
}

console.log('UniCommunauté : profils, clubs, entraide (exemples)…');
// Profils publics de démonstration : accroche et compétences (personnes fictives)
const profiles: [number, string, string[]][] = [
  [alice, 'Passionné de développement web, je cherche un binôme pour le hackathon', ['React', 'JavaScript', 'Figma']],
  [students[1], 'Bases de données et data, toujours partante pour réviser à plusieurs', ['SQL', 'Python', 'Excel']],
  [students[2], 'Réseaux et sécurité', ['Linux', 'Cisco', 'Wireshark']],
  [students[3], 'Design et communication du club tech', ['Canva', 'UI/UX', 'Rédaction']],
  [students[7], 'L3, je peux aider en algorithmique', ['Algorithmique', 'C', 'Java']],
  [yannick, 'L3 SIRT, téléphonie IP et réseaux mobiles', ['VoIP', 'Réseaux mobiles', 'Asterisk']],
];
for (const [id, headline, skills] of profiles) run('UPDATE users SET headline = ?, skills = ? WHERE id = ?', headline, JSON.stringify(skills), id);
const club = (name: string, category: string, description: string, contact: string, lead: number, members: number[]) => {
  const c = run('INSERT INTO clubs(name, category, description, contact, created_by) VALUES (?,?,?,?,?)', name, category, description, contact, lead).id;
  run("INSERT INTO club_members(club_id, user_id, role) VALUES (?,?, 'lead')", c, lead);
  for (const m of members) run("INSERT INTO club_members(club_id, user_id, role) VALUES (?,?, 'member')", c, m);
  return c;
};
const clubTech = club('Club Tech CERAP', 'tech', 'Exemple de club : ateliers de code, préparation des hackathons et entraide sur les projets tuteurés. Ouvert à toutes les filières.', 'Exemple : jeudi 17 h', alice, [students[1], students[2], students[3], yannick]);
club('Club Entrepreneuriat', 'entrepreneuriat', 'Exemple de club : rencontres avec des entrepreneurs, montage de projets et préparation aux Journées des PME.', 'Exemple : un samedi sur deux', students[3], [alice, students[7]]);
club('Club Sport et Bien-être', 'sport', 'Exemple de club : football, basket et course à pied entre étudiants, tous niveaux.', 'Exemple : mercredi 16 h', students[2], [students[4], students[5]]);
const clubPost = (c: number, author: number, daysAgo: number, body: string) => run('INSERT INTO club_posts(club_id, user_id, body, created_at) VALUES (?,?,?,?)', c, author, body, new Date(Date.now() - daysAgo * 86400_000).toISOString());
clubPost(clubTech, yannick, 3, 'Exemple : quelqu’un a déjà configuré un serveur Asterisk ? Je prépare une petite démonstration pour jeudi.');
clubPost(clubTech, alice, 1, 'Exemple : prochain atelier jeudi à 17 h, on construit une page web de A à Z.\nVenez avec votre ordinateur, débutants bienvenus !');
const help = (u: number, kind: string, topic: string, details: string) => run('INSERT INTO help_posts(user_id, kind, topic, details) VALUES (?,?,?,?)', u, kind, topic, details);
help(students[1], 'need', 'Graphes : algorithme de Dijkstra', 'Exemple : je bloque sur la preuve et l’implémentation, une heure à la bibliothèque ?');
help(students[7], 'offer', 'Algorithmique et C', 'Exemple : je peux aider les L1 et L2 le mardi après les cours.');
help(yannick, 'offer', 'Téléphonie IP (Asterisk)', 'Exemple : je montre comment monter un petit serveur VoIP pour le projet.');
help(students[4], 'need', 'Anglais technique', 'Exemple : je cherche quelqu’un pour pratiquer l’oral avant l’examen.');

console.log('UniSupport…');
const svcScol = run("INSERT INTO services(code, name, description, hours, sla_hours) VALUES ('SCOL','Secrétariat universitaire','Inscriptions, attestations, relevés de notes. CERAP / UJA, 15 avenue Jean Mermoz, Cocody, 08 BP 2088 Abidjan 08 · secretariat.universitaire@cerap-inades.org · (+225) 27 22 40 47 20 · WhatsApp (+225) 07 09 26 67 66.','Horaires à confirmer auprès du secrétariat',48)").id;
const svcInfo = run("INSERT INTO services(code, name, description, hours, sla_hours) VALUES ('DSI','Support informatique (démo)','Comptes, accès et matériel. Service de démonstration : à remplacer par le vrai service informatique de l’établissement.','Horaires à définir',24)").id;
run('INSERT INTO service_staff(service_id, user_id, is_lead) VALUES (?,?,1)', svcScol, officer);
run('INSERT INTO service_staff(service_id, user_id, is_lead) VALUES (?,?,1)', svcInfo, support);
const ticket = run("INSERT INTO tickets(number, requester_id, service_id, subject, description, priority, status, due_at) VALUES (?,?,?,?,?,'normale','received',?)",
  'T-2026-DEMO1', alice, svcScol, 'Demande d’attestation de scolarité', 'Bonjour, je souhaite obtenir une attestation de scolarité pour l’année en cours.', daysFromNow(2)).id;
run("INSERT INTO ticket_events(ticket_id, actor_id, action) VALUES (?,?, 'Demande créée')", ticket, alice);
run("INSERT INTO ticket_messages(ticket_id, author_id, body) VALUES (?,?,?)", ticket, officer, 'Bonjour, votre demande est en cours de traitement. Vous recevrez le document sous 48h.');

console.log('Notifications et préférences par défaut…');
run("INSERT INTO notifications(user_id, category, title, body, link) VALUES (?,?,?,?,?)", alice, 'assignment', 'Nouveau devoir', 'Mini-projet : page d’accueil responsive — à rendre bientôt', `/learn/devoirs/${asg1}`);
run("INSERT INTO notifications(user_id, category, title, body, link) VALUES (?,?,?,?,?)", alice, 'campus', 'Calendrier des examens publié', 'Consultez votre planning', '/campus');

// Historique d'activité pour alimenter UniProgress
for (let i = 1; i <= 10; i++) run("INSERT INTO activity_log(user_id, module, action, entity, entity_id, at) VALUES (?, 'learn', 'view', 'resource', ?, ?)", alice, i, daysFromNow(-i));
};

tx(seed);

console.log(`\n✅ Jeu de démonstration prêt.`);
console.log(`   Mot de passe commun : ${DEMO_PASSWORD}`);
console.log(`   Comptes : super.admin@ / admin@ / scolarite@ / support@ / prof.diarra@ / prof.aka@ / etudiant1..13@  (@demo.uniconnect.ci)`);
console.log(`   ⚠ Les comptes sensibles (superadmin/admin) devront configurer la double authentification à la première connexion.`);
process.exit(0);
