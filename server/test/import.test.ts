import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, PW, type World, type Client } from './helpers.ts';
import { parseCsv } from '../src/lib/csv.ts';

let w: World;
let admin: Client, officer: Client, teacher: Client, stu1: Client;
before(async () => { w = await boot(); admin = await as(w, 'admin', true); officer = await as(w, 'secretary'); teacher = await as(w, 'teacher'); stu1 = await as(w, 'stu1'); });
after(() => w.close());

const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const HEAD = 'date;debut;fin;type;matiere;enseignant;salle;groupe';
const imp = (c: Client, csv: string, dry = true) => c.post('/api/planning/import', { csv, dry_run: dry });
const count = () => db.get<any>('SELECT COUNT(*) AS n FROM timetable_entries').n as number;

describe('Lecture CSV', () => {
  test('séparateur détecté, guillemets, BOM, fins de ligne Windows, cellules vides', () => {
    assert.deepEqual(parseCsv('﻿a;b;c\r\n1;"x;y";"il dit ""oui"""\r\n'), [['a', 'b', 'c'], ['1', 'x;y', 'il dit "oui"']]);
    assert.deepEqual(parseCsv('a,b\n1,2\n\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
  });
  test('une formule n’est jamais évaluée (simple texte)', () => {
    assert.equal(parseCsv('a;b\n=1+1;@SUM(A1)')[1][0], '=1+1');
  });
});

describe('Import CSV de l’emploi du temps', () => {
  test('réservé aux gestionnaires du planning', async () => {
    for (const c of [teacher, stu1, w.client()]) assert.ok([401, 403].includes((await imp(c, `${HEAD}\n${day(5)};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`)).status));
    assert.equal((await imp(officer, `${HEAD}
${day(5)};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`)).status, 200, 'le secrétariat du département possède planning.manage');
    db.run("INSERT INTO user_permissions(user_id, permission_id, effect) SELECT ?, id, 'deny' FROM permissions WHERE code = 'planning.manage'", w.ids.secretary);
    assert.equal((await imp(await as(w, 'secretary'), `${HEAD}
${day(5)};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`)).status, 403, 'permission retirée individuellement');
    db.run('DELETE FROM user_permissions WHERE user_id = ?', w.ids.secretary);
  });

  test('vérification à blanc : rien n’est écrit, l’aperçu et les erreurs sont détaillés par ligne', async () => {
    const before = count();
    const csv = [HEAD,
      `${day(5)};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`,
      `${day(5)};10:00;12:00;TD;Algorithmique;teacher@test.ci;R1;gl l2 a`,        // nom de matière, groupe écrit autrement (accents/casse/tiret)
      `${day(6)};08:00;10:00;CM;INCONNUE;teacher@test.ci;R1;GL-L2 A`,             // matière inconnue
      `31/02/2099;08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`,                // date impossible
      `${day(6)};10:00;09:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`,                 // fin avant début
      `${day(6)};08:00;10:00;CM;ALGO;stu1@test.ci;R1;GL-L2 A`,                    // « enseignant » qui n'en est pas un
      `${day(6)};08:00;10:00;CM;RES;teacher@test.ci;R1;GL-L2 A`].join('\n');      // matière d'une autre filière
    const r = await imp(admin, csv);
    assert.equal(r.status, 200); assert.equal(r.json.dry_run, true); assert.equal(r.json.written, 0);
    assert.equal(r.json.total, 7); assert.equal(r.json.creatable, 2);
    assert.deepEqual(r.json.errors.map((e: any) => e.line), [4, 5, 6, 7, 8]);
    assert.match(r.json.errors[0].messages[0], /matière inconnue/); assert.match(r.json.errors[1].messages[0], /date invalide/);
    assert.match(r.json.errors[2].messages.join(' '), /fin doit être postérieure/); assert.match(r.json.errors[3].messages.join(' '), /enseignant inconnu/);
    assert.match(r.json.errors[4].messages.join(' '), /ne relève pas de la filière/);
    assert.equal(r.json.preview.length, 2); assert.equal(count(), before, 'la vérification à blanc a écrit des créneaux');
  });

  test('tout-ou-rien : une seule ligne fautive empêche toute écriture (422) et la réponse dit lesquelles', async () => {
    const before = count();
    const r = await imp(admin, `${HEAD}\n${day(5)};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A\n${day(5)};08:00;10:00;CM;ZZZ;teacher@test.ci;R1;GL-L2 A`, false);
    assert.equal(r.status, 422); assert.equal(r.json.error.code, 'import_invalid'); assert.equal(r.json.written, 0);
    assert.equal(count(), before);
  });

  test('conflits détectés dans le fichier (salle, enseignant, groupe) et avec le planning existant', async () => {
    const d = day(8);
    const r = await imp(admin, [HEAD,
      `${d};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`,
      `${d};09:00;11:00;TD;ALGO;teacher2@test.ci;R1;GL-L2 A`].join('\n'));   // même salle ET même groupe, chevauchement
    assert.equal(r.json.creatable, 1); assert.equal(r.json.errors.length, 1);
    assert.match(r.json.errors[0].messages.join(' '), /conflit avec la ligne 2 du même fichier/);
    // créneau existant en base
    await admin.post('/api/planning', { subject_id: w.ids.subjA, teacher_id: w.ids.teacher, room_id: w.ids.room1, group_id: w.ids.groupA, kind: 'CM', starts_at: `${day(9)}T08:00:00.000Z`, ends_at: `${day(9)}T10:00:00.000Z` });
    const r2 = await imp(admin, `${HEAD}\n${day(9)};09:00;11:00;TD;ALGO;teacher2@test.ci;R2;GL-L2 A`);
    assert.match(r2.json.errors[0].messages.join(' '), /conflit \(groupe\)/);
  });

  test('l’import réussit, notifie une seule fois par groupe, est tracé, et un réimport ne crée aucun doublon', async () => {
    const before = count();
    const csv = [HEAD,
      `${day(12)};08:00;10:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`,
      `${day(12)};10:00;12:00;TD;ALGO;teacher@test.ci;R1;GL-L2 A`,
      `${day(13)};08:00;10:00;EXAMEN;ALGO;teacher@test.ci;R1;GL-L2 A`].join('\n');
    const r = await imp(admin, csv, false);
    assert.equal(r.status, 201); assert.equal(r.json.written, 3); assert.equal(count(), before + 3);
    const a = db.get<any>("SELECT details, severity FROM audit_logs WHERE action = 'planning.imported' ORDER BY id DESC LIMIT 1");
    assert.equal(JSON.parse(a.details).rows, 3); assert.equal(a.severity, 'warning');
    const notes = db.all<any>("SELECT title, body FROM notifications WHERE user_id = ? AND title = 'Nouveau créneau' ORDER BY id DESC", w.ids.stu1);
    assert.equal(notes.filter((n) => /3 créneaux ajoutés/.test(n.body)).length, 1, 'une notification par groupe attendue, pas une par créneau');
    // les étudiants du groupe voient ces créneaux ; l'autre groupe non
    const mine = (await stu1.get(`/api/planning?from=${day(11)}&to=${day(15)}`)).json.entries;
    assert.equal(mine.length, 3);
    const again = await imp(admin, csv, false);
    assert.equal(again.status, 201); assert.equal(again.json.written, 0); assert.equal(again.json.skippedExisting, 3);
    assert.equal(count(), before + 3, 'un réimport a créé des doublons');
  });

  test('en-têtes obligatoires, limites de taille et de lignes', async () => {
    assert.equal((await imp(admin, 'date;debut\n2030-01-01;08:00')).status, 400);
    assert.equal((await imp(admin, 'date;debut;fin;type;matiere;enseignant;salle;groupe')).status, 400);
    assert.equal((await imp(admin, 'x'.repeat(300_001))).status, 422);
    const rows = Array.from({ length: 1001 }, (_, i) => `${day(20)};08:00;09:00;CM;ALGO;teacher@test.ci;R1;GL-L2 A`);
    assert.equal((await imp(admin, [HEAD, ...rows].join('\n'))).status, 400);
  });
});

describe('Import CSV des inscriptions (rattachement des étudiants)', () => {
  const roster = (c: Client, csv: string, dry = true) => c.post('/api/admin/users/import-roster', { csv, dry_run: dry });
  const row = (m: string) => db.get<any>('SELECT program_id, level_id, group_id FROM users WHERE matricule = ?', m);

  test('réservé à users.manage ; la vérification à blanc ne modifie rien et détaille chaque ligne', async () => {
    assert.equal((await roster(teacher, 'matricule;filiere;niveau\nM0001;GL;L2')).status, 403);
    assert.equal((await roster(w.client(), 'matricule;filiere;niveau\nM0001;GL;L2')).status, 401);
    const before = JSON.stringify([row('M0001'), row('M0002'), row('M0003')]);
    const r = await roster(admin, ['matricule;filiere;niveau;groupe',
      'M0001;Systèmes;Licence 3;SIR-L3 A',          // changement (nom de filière et niveau complets, accents)
      'm0002;gl;l2;gl l2 a',                         // identique (casse, tiret) → inchangé
      'INCONNU9;GL;L2;',                             // aucun compte
      'M0003;Filière-fantôme;L3;',                   // filière inconnue
      'M0003;SIR;L3;Groupe-fantôme'].join('\n'));    // groupe inconnu
    assert.equal(r.status, 200); assert.equal(r.json.dry_run, true); assert.equal(r.json.written, 0);
    assert.equal(r.json.updatable, 1); assert.equal(r.json.unchanged, 1);
    assert.deepEqual(r.json.errors.map((e: any) => e.line), [4, 5, 6]);
    assert.match(r.json.errors[0].messages[0], /aucun compte/); assert.match(r.json.errors[1].messages.join(' '), /filière inconnue/); assert.match(r.json.errors[2].messages.join(' '), /groupe inconnu/);
    assert.equal(JSON.stringify([row('M0001'), row('M0002'), row('M0003')]), before, 'la vérification à blanc a modifié des comptes');
  });

  test('tout-ou-rien : une ligne fautive empêche toute modification', async () => {
    const before = JSON.stringify(row('M0001'));
    const r = await roster(admin, 'matricule;filiere;niveau;groupe\nM0001;SIR;L3;SIR-L3 A\nINCONNU9;GL;L2;', false);
    assert.equal(r.status, 422); assert.equal(r.json.written, 0); assert.equal(JSON.stringify(row('M0001')), before);
  });

  test('comptes non étudiants refusés, doublons dans le fichier signalés, colonne e-mail acceptée', async () => {
    const r = await roster(admin, 'email;filiere;niveau\nteacher@test.ci;GL;L2\nstu1@test.ci;GL;L2\nstu1@test.ci;GL;L2');
    assert.match(r.json.errors.find((e: any) => e.line === 2).messages.join(' '), /pas un compte étudiant/);
    assert.match(r.json.errors.find((e: any) => e.line === 4).messages.join(' '), /déjà présent plus haut/);
    assert.equal((await roster(admin, 'nom;filiere;niveau\nx;GL;L2')).status, 400);
  });

  test('l’écriture exige une réauthentification récente, est tracée, et déplace bien l’étudiant', async () => {
    const csv = 'matricule;filiere;niveau;groupe\nM0001;SIR;L3;SIR-L3 A';
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.admin);
    assert.equal((await roster(admin, csv, true)).status, 200, 'la vérification à blanc ne demande pas de mot de passe');
    const need = await roster(admin, csv, false);
    assert.equal(need.status, 428); assert.equal(need.json.error.code, 'reauth_required');
    assert.equal(row('M0001').program_id, w.ids.prog, 'écriture sans réauthentification');
    assert.equal((await admin.post('/api/auth/reauth', { password: PW })).status, 200);
    const ok = await roster(admin, csv, false);
    assert.equal(ok.status, 201); assert.equal(ok.json.written, 1);
    assert.deepEqual([row('M0001').program_id, row('M0001').level_id, row('M0001').group_id], [w.ids.prog2, w.ids.l3, w.ids.groupB]);
    const a = db.get<any>("SELECT details, severity FROM audit_logs WHERE action = 'admin.roster_imported' ORDER BY id DESC LIMIT 1");
    assert.equal(JSON.parse(a.details).rows, 1); assert.equal(a.severity, 'warning');
  });

  test('changer de filière sans préciser de groupe retire l’ancien groupe devenu incohérent', async () => {
    const ok = await roster(admin, 'matricule;filiere;niveau\nM0001;GL;L2', false);
    assert.equal(ok.status, 201);
    const r = row('M0001'); assert.deepEqual([r.program_id, r.level_id, r.group_id], [w.ids.prog, w.ids.l2, null]);
  });
});
