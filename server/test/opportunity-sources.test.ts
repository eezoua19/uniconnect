import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { isOfficialUrl, sourceNameFor, OPPORTUNITY_SOURCES } from '../src/lib/opportunitySources.ts';

let w: World;
let s1: Client, officer: Client;
before(async () => {
  w = await boot();
  [s1, officer] = await Promise.all(['stu1', 'officer'].map((k) => as(w, k)));
});
after(() => w.close());

const future = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
const frDate = (iso: string) => iso.split('-').reverse().join('/');

describe('Sources des opportunités : emploi.ci et sites officiels de l’État', () => {
  test('reconnaît les sites de l’État et les organismes publics, pas les autres', () => {
    for (const u of ['https://bourses.diplomatie.gouv.ci/bourse/details/292', 'https://www.fonctionpublique.gouv.ci/', 'https://agenceemploijeunes.ci/stages', 'https://epedago.men-deco.org/cafop-ia']) assert.ok(isOfficialUrl(u), u);
    for (const u of ['https://www.emploi.ci/offre/123', 'https://gouv.ci.example.com/', 'https://fauxgouv.ci/', null, 'pas une url']) assert.ok(!isOfficialUrl(u as any), String(u));
  });
  test('déduit le nom de la source depuis le lien', () => {
    assert.equal(sourceNameFor('https://www.emploi.ci/offre-stage-123'), 'Emploi.ci');
    assert.equal(sourceNameFor('https://bourses.diplomatie.gouv.ci/bourse/details/293'), 'Portail des bourses — ministère des Affaires étrangères');
    assert.equal(sourceNameFor('https://acme.example/stage'), 'acme.example');
  });
  test('la liste des sources est servie aux étudiants et contient emploi.ci et des sites .gouv.ci', async () => {
    const r = await s1.get('/api/opportunities/sources');
    assert.equal(r.status, 200);
    assert.equal(r.json.length, OPPORTUNITY_SOURCES.length);
    assert.ok(r.json.some((s: any) => s.id === 'emploi-ci' && !s.official));
    assert.ok(r.json.some((s: any) => s.official && /\.gouv\.ci/.test(s.url)));
  });
  test('le lien vers l’offre d’origine est obligatoire', async () => {
    const r = await s1.post('/api/opportunities', { kind: 'stage', title: 'Stage sans lien', organization: 'ACME', description: 'Description suffisamment longue.' });
    assert.equal(r.status, 422); assert.match(JSON.stringify(r.json.error.details), /url/);
  });
  test('la source est enregistrée (déduite du lien), l’offre officielle est signalée et datée à la publication', async () => {
    const r = await officer.post('/api/opportunities', { kind: 'bourse', title: 'Bourse de test officielle', organization: 'État', description: 'Description suffisamment longue.', deadline: future(20), url: 'https://bourses.diplomatie.gouv.ci/bourse/details/999' });
    assert.equal(r.status, 201); assert.equal(r.json.status, 'approved');
    const o = (await s1.get(`/api/opportunities/${r.json.id}`)).json;
    assert.equal(o.source, 'Portail des bourses — ministère des Affaires étrangères');
    assert.equal(o.official, true);
    assert.ok(o.verified_at, 'date de vérification');
    const list = (await s1.get('/api/opportunities')).json.find((x: any) => x.id === r.json.id);
    assert.equal(list.official, true);
  });
  test('une proposition d’étudiant n’est datée « vérifiée » qu’à l’approbation', async () => {
    const r = await s1.post('/api/opportunities', { kind: 'stage', title: 'Stage relevé sur emploi.ci', organization: 'Entreprise', description: 'Description suffisamment longue.', url: 'https://www.emploi.ci/offre-stage-test', source: '' });
    const id = r.json.id;
    let o = db.get<any>('SELECT * FROM opportunities WHERE id = ?', id);
    assert.equal(o.source, 'Emploi.ci'); assert.equal(o.verified_at, null);
    assert.equal((await officer.post(`/api/opportunities/${id}/review`, { decision: 'approved' })).status, 200);
    o = db.get<any>('SELECT * FROM opportunities WHERE id = ?', id);
    assert.ok(o.verified_at);
    assert.equal((await s1.get(`/api/opportunities/${id}`)).json.official, false, 'emploi.ci est une référence, pas un site de l’État');
  });
});

describe('Import CSV des opportunités (Scolarité)', () => {
  const header = 'type;titre;organisme;description;eligibilite;lieu;date_limite;lien;source';
  const line = (n: number, extra: Partial<Record<'type' | 'date' | 'lien', string>> = {}) =>
    `${extra.type ?? 'Stage'};Stage numéro ${n};Entreprise ${n};Stage de trois mois en développement web.;Licence 3;Abidjan;${extra.date ?? frDate(future(30))};${extra.lien ?? `https://www.emploi.ci/offre-import-${n}`};`;

  test('réservé aux responsables qui valident les opportunités', async () => {
    assert.equal((await s1.post('/api/opportunities/import', { csv: `${header}\n${line(1)}` })).status, 403);
  });
  test('vérification à blanc : rien n’est écrit, erreurs ligne par ligne', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM opportunities').n;
    const csv = [header, line(1), line(2, { type: 'loterie' }), line(3, { lien: 'javascript:alert(1)' }), line(4, { date: '01/01/2020' })].join('\n');
    const r = await officer.post('/api/opportunities/import', { csv });
    assert.equal(r.status, 200); assert.equal(r.json.dry_run, true);
    assert.equal(r.json.importable, 1);
    assert.deepEqual(r.json.errors.map((e: any) => e.line), [3, 4, 5]);
    assert.match(r.json.errors[2].message, /passée/);
    assert.equal(r.json.preview[0].source, 'Emploi.ci');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM opportunities').n, before);
  });
  test('tout ou rien : une ligne fausse bloque l’écriture', async () => {
    const r = await officer.post('/api/opportunities/import', { csv: [header, line(5), line(6, { type: 'loterie' })].join('\n'), dry_run: false });
    assert.equal(r.status, 422); assert.equal(r.json.written, 0);
    assert.ok(!db.get('SELECT 1 AS x FROM opportunities WHERE url = ?', 'https://www.emploi.ci/offre-import-5'));
  });
  test('publie les offres avec leur source, et ignore les doublons à la réimportation', async () => {
    const csv = [header, line(7), line(8, { type: 'bourses', lien: 'https://bourses.diplomatie.gouv.ci/bourse/details/7008' })].join('\n');
    const r = await officer.post('/api/opportunities/import', { csv, dry_run: false });
    assert.equal(r.status, 201); assert.equal(r.json.written, 2);
    const o = db.get<any>('SELECT * FROM opportunities WHERE url = ?', 'https://bourses.diplomatie.gouv.ci/bourse/details/7008');
    assert.equal(o.kind, 'bourse'); assert.equal(o.status, 'approved'); assert.ok(o.verified_at);
    assert.equal(o.source, 'Portail des bourses — ministère des Affaires étrangères');
    assert.ok((await s1.get('/api/opportunities')).json.some((x: any) => x.id === o.id), 'visible des étudiants');
    const again = await officer.post('/api/opportunities/import', { csv, dry_run: false });
    assert.equal(again.json.written, 0); assert.equal(again.json.duplicates, 2);
  });
  test('refuse un fichier sans les colonnes obligatoires', async () => {
    const r = await officer.post('/api/opportunities/import', { csv: 'titre;organisme\nA;B' });
    assert.equal(r.status, 400); assert.match(r.json.error.message, /Colonnes manquantes/);
  });
});
