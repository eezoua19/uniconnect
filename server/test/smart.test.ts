import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World } from './helpers.ts';
import { planDelivery, inQuietHours, sendDigests, notify, type DeliveryContext } from '../src/lib/notify.ts';
import { keywords, similar } from '../src/lib/lostMatch.ts';
import { render, safeInternalLink, matches } from '../src/lib/automation.ts';
import { publish } from '../src/lib/bus.ts';

let w: World;
before(async () => { w = await boot(); });
after(async () => { await w.close(); });

const ctx = (o: Partial<DeliveryContext> = {}): DeliveryContext => ({ category: 'assignment', priority: 'normal', pref: null, settings: null, pushedLastHour: 0, hasPushDevice: true, nowMs: Date.UTC(2026, 10, 26, 12, 0), ...o });
const T = (h: number, m = 0) => Date.UTC(2026, 10, 26, h, m);

describe('Règles de remise des notifications (pures)', () => {
  test('plage de silence : fenêtre simple, fenêtre qui passe minuit, décalage horaire, plage vide', () => {
    assert.equal(inQuietHours('13:00', '15:00', 0, T(14)), true);
    assert.equal(inQuietHours('13:00', '15:00', 0, T(15)), false);
    assert.equal(inQuietHours('22:00', '07:00', 0, T(23)), true);
    assert.equal(inQuietHours('22:00', '07:00', 0, T(3)), true);
    assert.equal(inQuietHours('22:00', '07:00', 0, T(12)), false);
    assert.equal(inQuietHours('22:00', '07:00', 60, T(21, 30)), true, 'à UTC+1 il est 22 h 30');
    assert.equal(inQuietHours(null, null, 0, T(3)), false);
    assert.equal(inQuietHours('08:00', '08:00', 0, T(8)), false);
  });
  test('push : normal envoyé le jour, bloqué pendant le silence, urgent toujours envoyé, secondaire jamais', () => {
    const quiet = { quiet_from: '22:00', quiet_to: '07:00', utc_offset_min: 0, push_max_per_hour: 6 };
    assert.equal(planDelivery(ctx()).push, true);
    assert.equal(planDelivery(ctx({ settings: quiet, nowMs: T(23) })).push, false);
    assert.equal(planDelivery(ctx({ settings: quiet, nowMs: T(23), priority: 'high' })).push, true);
    assert.equal(planDelivery(ctx({ priority: 'low' })).push, false);
    assert.equal(planDelivery(ctx({ hasPushDevice: false })).push, false);
    assert.equal(planDelivery(ctx({ pref: { in_app: 1, email: 0, push: 0, digest: 0 } })).push, false);
  });
  test('plafond horaire : les informations normales sont limitées, les urgentes passent', () => {
    const s = { quiet_from: null, quiet_to: null, utc_offset_min: 0, push_max_per_hour: 3 };
    assert.equal(planDelivery(ctx({ settings: s, pushedLastHour: 2 })).push, true);
    assert.equal(planDelivery(ctx({ settings: s, pushedLastHour: 3 })).push, false);
    assert.equal(planDelivery(ctx({ settings: s, pushedLastHour: 3, priority: 'high' })).push, true);
  });
  test('e-mail : immédiat par défaut, récapitulatif si secondaire ou choisi ; catégorie désactivée : rien ; sécurité : jamais bloquée', () => {
    const p = (digest: number) => ({ in_app: 1, email: 1, push: 1, digest });
    assert.deepEqual(planDelivery(ctx({ pref: p(0) })), { inApp: true, push: true, emailNow: true, emailDigest: false });
    assert.equal(planDelivery(ctx({ pref: p(1) })).emailDigest, true);
    assert.equal(planDelivery(ctx({ pref: p(0), priority: 'low' })).emailDigest, true);
    assert.equal(planDelivery(ctx({ pref: { in_app: 0, email: 1, push: 1, digest: 0 } })).inApp, false);
    const sec = planDelivery(ctx({ category: 'security', pref: { in_app: 0, email: 1, push: 0, digest: 1 }, settings: { quiet_from: '00:00', quiet_to: '23:59', utc_offset_min: 0, push_max_per_hour: 1 }, pushedLastHour: 9 }));
    assert.deepEqual(sec, { inApp: true, push: true, emailNow: true, emailDigest: false });
  });
});

describe('Notifications en base', () => {
  test('préférences d’e-mail : immédiat, puis récapitulatif quotidien unique, sans sécurité ni notifications déjà lues', () => {
    const uid = w.ids.stu1;
    db.run("INSERT OR REPLACE INTO notification_prefs(user_id, category, in_app, email, push, digest) VALUES (?, 'campus', 1, 1, 1, 1)", uid);
    db.run("INSERT OR REPLACE INTO notification_prefs(user_id, category, in_app, email, push, digest) VALUES (?, 'event', 1, 1, 1, 0)", uid);
    const mails = () => db.get<any>("SELECT COUNT(*) AS n FROM mail_outbox WHERE to_email = 'stu1@test.ci'").n;
    const m0 = mails();
    notify([uid], { category: 'event', title: 'Événement immédiat', dedupeKey: 'd1' });
    assert.equal(mails(), m0 + 1, 'catégorie en mode immédiat : un e-mail tout de suite');
    notify([uid], { category: 'campus', title: 'Annonce A', link: '/campus/1', dedupeKey: 'd2' });
    notify([uid], { category: 'campus', title: 'Annonce B', dedupeKey: 'd3' });
    notify([uid], { category: 'event', title: 'Info secondaire', priority: 'low', dedupeKey: 'd4' });
    assert.equal(mails(), m0 + 1, 'récapitulatif et secondaire : aucun e-mail immédiat');
    notify([uid], { category: 'security', title: 'Alerte', dedupeKey: 'd5' });
    assert.equal(mails(), m0 + 1, 'la sécurité n’a pas d’e-mail ici : pas de préférence e-mail enregistrée pour cette catégorie');
    const read = db.get<any>("SELECT id FROM notifications WHERE user_id = ? AND dedupe_key = 'd3'", uid).id;
    db.run('UPDATE notifications SET read_at = ? WHERE id = ?', new Date().toISOString(), read);
    assert.equal(sendDigests(), 1, 'un seul récapitulatif pour la personne');
    assert.equal(mails(), m0 + 2);
    const body = db.get<any>("SELECT body FROM mail_outbox WHERE to_email = 'stu1@test.ci' ORDER BY id DESC").body as string;
    assert.match(body, /Annonce A/); assert.match(body, /Info secondaire/);
    assert.doesNotMatch(body, /Annonce B/, 'déjà lue : non répétée');
    assert.doesNotMatch(body, /Alerte/);
    assert.equal(sendDigests(), 0, 'déjà envoyé : rien de plus');
  });
  test('API des plages de silence : lecture, validation, enregistrement', async () => {
    const c = await as(w, 'stu2');
    assert.deepEqual((await c.get('/api/auth/notification-settings')).json, { quiet_from: null, quiet_to: null, utc_offset_min: 0, push_max_per_hour: 6 });
    assert.equal((await c.put('/api/auth/notification-settings', { quiet_from: '25:00', quiet_to: '07:00' })).status, 422);
    assert.equal((await c.put('/api/auth/notification-settings', { quiet_from: '22:00', quiet_to: null })).status, 422);
    assert.equal((await c.put('/api/auth/notification-settings', { quiet_from: '22:00', quiet_to: '07:00', push_max_per_hour: 3 })).status, 200);
    assert.equal((await c.get('/api/auth/notification-settings')).json.quiet_from, '22:00');
    const prefs = await c.get('/api/auth/notification-prefs');
    assert.ok(prefs.json.every((p: any) => 'push' in p && 'digest' in p));
    const put = await c.put('/api/auth/notification-prefs', prefs.json.map((p: any) => ({ category: p.category, in_app: true, email: true, push: false, digest: true })));
    assert.equal(put.status, 200);
    const sec = (await c.get('/api/auth/notification-prefs')).json.find((p: any) => p.category === 'security');
    assert.equal(sec.push, 1, 'la sécurité ne peut pas être coupée'); assert.equal(sec.digest, 0);
  });
});

describe('Automatisations', () => {
  const base = { name: 'Objet récupéré', event: 'lost.status_changed', conditions: [{ field: 'status', op: 'eq', value: 'recovered' }], audience: { type: 'concerned', field: 'reporterId' }, category: 'lost', title_tpl: 'Bonne nouvelle : {title}', body_tpl: 'Statut : {status}', link_tpl: '/trouve/{itemId}', priority: 'normal' };
  let ruleId: number;

  test('réservé à l’administration : visiteur 401, étudiant 403, administrateur autorisé', async () => {
    assert.equal((await w.client().get('/api/automation/rules')).status, 401);
    assert.equal((await (await as(w, 'stu1')).get('/api/automation/rules')).status, 403);
    assert.equal((await (await as(w, 'teacher')).get('/api/automation/rules')).status, 403);
    assert.equal((await (await as(w, 'admin', true)).get('/api/automation/meta')).status, 200);
  });
  test('validation : événement, champ, lien externe, audience trop large, catégorie sécurité, modèle inconnu sont refusés', async () => {
    const a = await as(w, 'admin', true);
    const bad = async (patch: object, why: string) => assert.equal((await a.post('/api/automation/rules', { ...base, ...patch })).status, 400, why);
    await bad({ event: 'security.alert' }, 'événement non automatisable');
    await bad({ conditions: [{ field: 'inexistant', op: 'eq', value: 'x' }] }, 'champ inconnu');
    await bad({ link_tpl: '//evil.example/x' }, 'lien protocole-relatif');
    await bad({ link_tpl: 'https://evil.example' }, 'lien externe');
    await bad({ audience: { type: 'students' } }, 'tous les étudiants sans filtre');
    await bad({ audience: { type: 'concerned', field: 'title' } }, 'champ qui n’est pas une personne');
    await bad({ category: 'security' }, 'catégorie sécurité');
    await bad({ title_tpl: 'Bonjour {secret}' }, 'variable inconnue');
    await bad({ audience: { type: 'permission', permission: 'n.existe.pas' } }, 'droit inconnu');
    assert.equal((await a.post('/api/automation/rules', { ...base, name: 'x' })).status, 422, 'nom trop court');
  });
  test('création, déclenchement réel par un événement métier, notification rendue, exécution tracée', async () => {
    const a = await as(w, 'admin', true);
    const r = await a.post('/api/automation/rules', base);
    assert.equal(r.status, 201);
    ruleId = r.json.id;
    publish('lost.status_changed', { itemId: 7, reporterId: w.ids.stu1, status: 'recovered', title: 'Clé USB', actorId: w.ids.officer });
    const n = db.get<any>("SELECT * FROM notifications WHERE user_id = ? AND title LIKE 'Bonne nouvelle%'", w.ids.stu1);
    assert.equal(n.title, 'Bonne nouvelle : Clé USB'); assert.equal(n.body, 'Statut : recovered'); assert.equal(n.link, '/trouve/7');
    const runs = (await a.get(`/api/automation/runs?rule_id=${ruleId}`)).json;
    assert.equal(runs.length, 1); assert.equal(runs[0].status, 'done'); assert.equal(runs[0].recipients, 1);
    assert.ok(db.get<any>("SELECT id FROM audit_logs WHERE action = 'automation.rule_created'"));
  });
  test('condition non remplie : rien ne part et rien n’est tracé ; même événement rejoué : aucune notification en double', async () => {
    const count = () => db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Bonne nouvelle%'").n;
    const before = count();
    publish('lost.status_changed', { itemId: 8, reporterId: w.ids.stu1, status: 'found', title: 'Sac', actorId: w.ids.officer });
    assert.equal(count(), before);
    publish('lost.status_changed', { itemId: 7, reporterId: w.ids.stu1, status: 'recovered', title: 'Clé USB', actorId: w.ids.officer });
    assert.equal(count(), before, 'idempotent : même règle, même événement');
  });
  test('règle désactivée : sans effet ; réactivée : de nouveau active', async () => {
    const a = await as(w, 'admin', true);
    assert.equal((await a.patch(`/api/automation/rules/${ruleId}/enabled`, { enabled: false })).status, 200);
    const before = db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Bonne nouvelle%'").n;
    publish('lost.status_changed', { itemId: 9, reporterId: w.ids.stu2, status: 'recovered', title: 'Livre', actorId: w.ids.officer });
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Bonne nouvelle%'").n, before);
    await a.patch(`/api/automation/rules/${ruleId}/enabled`, { enabled: true });
    publish('lost.status_changed', { itemId: 10, reporterId: w.ids.stu2, status: 'recovered', title: 'Écharpe', actorId: w.ids.officer });
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Bonne nouvelle%'").n, before + 1);
  });
  test('la personne à l’origine de l’action n’est jamais prévenue de sa propre action', async () => {
    const before = db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Bonne nouvelle%'", w.ids.stu3).n;
    publish('lost.status_changed', { itemId: 11, reporterId: w.ids.stu3, status: 'recovered', title: 'Stylo', actorId: w.ids.stu3 });
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Bonne nouvelle%'", w.ids.stu3).n, before);
    const last = db.get<any>('SELECT status, detail FROM automation_runs WHERE rule_id = ? ORDER BY id DESC', ruleId);
    assert.equal(last.status, 'skipped'); assert.equal(last.detail, 'aucun destinataire');
  });
  test('essai à blanc : annonce le nombre de destinataires sans rien envoyer', async () => {
    const a = await as(w, 'admin', true);
    const n0 = db.get<any>('SELECT COUNT(*) AS n FROM notifications').n;
    const p = await a.post(`/api/automation/rules/${ruleId}/preview`, { payload: { status: 'recovered', reporterId: w.ids.stu3, title: 'Test', itemId: 1 } });
    assert.equal(p.json.triggers, true); assert.equal(p.json.recipients, 1); assert.equal(p.json.title, 'Bonne nouvelle : Test'); assert.equal(p.json.link, '/trouve/1');
    assert.equal((await a.post(`/api/automation/rules/${ruleId}/preview`, { payload: { status: 'autre' } })).json.triggers, false);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM notifications').n, n0);
  });
  test('audience par filtre : étudiants du groupe seulement ; plafond de 30 exécutions par heure puis « ignorée » tracée', async () => {
    const a = await as(w, 'admin', true);
    const r = await a.post('/api/automation/rules', { name: 'Nouveau cours groupe', event: 'learn.resource_published', conditions: [], audience: { type: 'students', group_id: w.ids.groupB }, category: 'learn', title_tpl: 'Ressource : {title}', priority: 'normal' });
    assert.equal(r.status, 201);
    for (let i = 0; i < 31; i++) publish('learn.resource_published', { courseId: 1, resourceId: 1000 + i, title: `R${i}`, actorId: w.ids.teacher });
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Ressource :%'", w.ids.stu3).n, 30);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Ressource :%'", w.ids.stu1).n, 0, 'hors du groupe : rien');
    const last = db.get<any>('SELECT status, detail FROM automation_runs WHERE rule_id = ? ORDER BY id DESC', r.json.id);
    assert.equal(last.status, 'skipped'); assert.match(last.detail, /plafond/);
  });
  test('suppression : la règle et son historique disparaissent, l’action est journalisée', async () => {
    const a = await as(w, 'admin', true);
    assert.equal((await a.del(`/api/automation/rules/${ruleId}`)).status, 200);
    assert.equal((await a.del(`/api/automation/rules/${ruleId}`)).status, 404);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM automation_runs WHERE rule_id = ?', ruleId).n, 0);
    assert.ok(db.get<any>("SELECT id FROM audit_logs WHERE action = 'automation.rule_deleted'"));
  });
  test('outils purs : modèles sans évaluation de code, liens internes seulement, conditions', () => {
    assert.equal(render('Bonjour {name} {inconnu}!', { name: 'Awa' }), 'Bonjour Awa !');
    assert.equal(render('{__proto__}{constructor}', {}), '');
    assert.equal(safeInternalLink('/trouve/3?x=1'), '/trouve/3?x=1');
    for (const l of ['//evil.example', 'https://x.y', 'javascript:alert(1)', '/a:b', 'trouve/3']) assert.equal(safeInternalLink(l), undefined, l);
    assert.equal(matches([{ field: 'a', op: 'contains', value: 'BC' }], { a: 'abcd' }), true);
    assert.equal(matches([{ field: 'a', op: 'neq', value: 'x' }, { field: 'b', op: 'eq', value: '1' }], { a: 'y', b: 2 }), false);
  });
});

describe('Rapprochement objets perdus / trouvés', () => {
  test('mots significatifs et ressemblance (catégorie, date, mots communs)', () => {
    assert.deepEqual([...keywords('Clé USB noire Kingston')].sort(), ['kingston', 'usb'].filter((x) => x.length >= 4).sort());
    const a = { title: 'Clé USB Kingston', category: 'Électronique', occurred_on: '2026-11-20' };
    assert.equal(similar(a, { title: 'kingston 32 Go', category: 'Électronique', occurred_on: '2026-11-25' }), true);
    assert.equal(similar(a, { title: 'kingston 32 Go', category: 'Clés', occurred_on: '2026-11-25' }), false);
    assert.equal(similar(a, { title: 'kingston 32 Go', category: 'Électronique', occurred_on: '2026-09-01' }), false);
    assert.equal(similar(a, { title: 'Chargeur Samsung', category: 'Électronique', occurred_on: '2026-11-20' }), false);
  });
  test('une déclaration « trouvé » rapproche l’objet « perdu » : les deux déclarants sont prévenus, sans donnée personnelle', async () => {
    const c1 = await as(w, 'stu1'); const c2 = await as(w, 'stu3');
    const lost = await c1.post('/api/lost', { kind: 'lost', title: 'Calculatrice Casio fx-92', description: 'Perdue en amphi', category: 'Électronique', location: 'Amphi A', occurred_on: new Date().toISOString() });
    assert.equal(lost.status, 201);
    const other = await c2.post('/api/lost', { kind: 'found', title: 'Sac de sport rouge', description: 'Trouvé dans la cour centrale', category: 'Sacs', location: 'Cour', occurred_on: new Date().toISOString() });
    assert.equal(other.status, 201);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE dedupe_key LIKE 'match:%'").n, 0, 'catégories différentes : aucun rapprochement');
    const found = await c2.post('/api/lost', { kind: 'found', title: 'Casio fx-92 grise', description: 'Trouvée dans le couloir', category: 'Électronique', location: 'Couloir B', occurred_on: new Date().toISOString() });
    assert.equal(found.status, 201);
    const forOwner = db.get<any>("SELECT * FROM notifications WHERE user_id = ? AND dedupe_key LIKE 'match:%'", w.ids.stu1);
    const forFinder = db.get<any>("SELECT * FROM notifications WHERE user_id = ? AND dedupe_key LIKE 'match:%'", w.ids.stu3);
    assert.equal(forOwner.priority, 'high'); assert.equal(forOwner.link, `/trouve/${found.json.id}`);
    assert.equal(forFinder.link, `/trouve/${lost.json.id}`);
    for (const n of [forOwner, forFinder]) assert.doesNotMatch(`${n.title} ${n.body}`, /@|Stu1|Stu3|Test/, 'aucune information personnelle');
    // une personne n'est jamais prévenue de sa propre déclaration
    const same = await c1.post('/api/lost', { kind: 'found', title: 'Casio fx-92 bis', description: 'Description suffisamment longue', category: 'Électronique', location: 'Cour Y', occurred_on: new Date().toISOString() });
    assert.equal(same.status, 201);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND dedupe_key LIKE ?", w.ids.stu1, `match:${lost.json.id}:${same.json.id}`).n, 0);
  });
});
