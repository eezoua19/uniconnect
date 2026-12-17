import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';
import { parseAejPage, kindOf, toOpportunity, syncExternalOffers, lastSync, type ExternalOffer } from '../src/lib/opportunitySync.ts';

let w: World;
let s1: Client;
before(async () => {
  w = await boot();
  s1 = await as(w, 'stu1');
});
after(() => w.close());

const today = new Date().toISOString().slice(0, 10);
/** Offre au format de la page AEJ (relevé réel du 17/12/2026, champs identiques). */
const offer = (id: number, extra: Partial<ExternalOffer> = {}): ExternalOffer => ({
  id, titre: `QA Lead ${id} - Abidjan`, entreprise: 'Africawork', type_contrat: 'CDI & CDD', secteur: null, localisation: 'Abidjan',
  date_publication: today, date_expiration: null, source: 'emploi.ci', source_label: 'EmploiCI',
  url_externe: `https://www.emploi.ci/offre-emploi-cote-ivoire/qa-lead-${id}`, ...extra,
});
/** Page HTML Inertia telle que servie par agenceemploijeunes.ci (JSON échappé dans data-page). */
const page = (offers: ExternalOffer[], current: number, last: number) => {
  const json = JSON.stringify({ component: 'Opportunite', props: { offres: { current_page: current, last_page: last, per_page: 12, total: last * 12, data: offers } } });
  return `<!DOCTYPE html><html><body><div id="app" data-page="${json.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#039;')}"></div></body></html>`;
};
function fakeAej(pages: ExternalOffer[][], calls: string[] = []) {
  return async (url: string) => {
    calls.push(url);
    const n = Number(new URL(url).searchParams.get('page'));
    return { status: 200, text: async () => page(pages[n - 1] ?? [], n, pages.length) };
  };
}

describe('Lecture de la page AEJ', () => {
  test('extrait les offres de l’attribut data-page, apostrophes et esperluettes comprises', () => {
    const p = parseAejPage(page([offer(1, { titre: 'Chargé d’études & RH', entreprise: "L'Atelier" })], 1, 3))!;
    assert.equal(p.lastPage, 3); assert.equal(p.offers[0].titre, 'Chargé d’études & RH'); assert.equal(p.offers[0].entreprise, "L'Atelier");
  });
  test('renvoie null pour une page de vérification anti-robots', () => {
    assert.equal(parseAejPage('<html><title>Un instant…</title>Vérification de sécurité en cours</html>'), null);
  });
  test('reconnaît les stages', () => {
    assert.equal(kindOf({ titre: 'Stagiaire en ressources humaines (H/F)', type_contrat: null }), 'stage');
    assert.equal(kindOf({ titre: 'Comptable', type_contrat: 'Stage' }), 'stage');
    assert.equal(kindOf({ titre: 'Comptable junior', type_contrat: 'CDI' }), 'emploi');
  });
  test('date limite : celle de l’offre, sinon 30 jours après la publication ; refuse les liens non http(s)', () => {
    assert.equal(toOpportunity(offer(2, { date_expiration: '2027-01-15T00:00:00Z' }))!.deadline, '2027-01-15');
    assert.equal(toOpportunity(offer(3, { date_publication: '2026-12-01' }))!.deadline, '2026-12-31');
    assert.equal(toOpportunity(offer(4, { url_externe: 'javascript:alert(1)' })), null);
    const r = toOpportunity(offer(5))!;
    assert.equal(r.source, 'EmploiCI (via l’Agence Emploi Jeunes)'); assert.equal(r.external_id, 'aej:5');
  });
});

describe('Synchronisation automatique emploi.ci (via l’AEJ)', () => {
  test('première synchronisation : tout l’historique, page par page, sans alerte de masse', async () => {
    await s1.put('/api/opportunities/alerts/me', { kinds: ['emploi', 'stage'] });
    const calls: string[] = [];
    const pages = [[offer(101), offer(102, { titre: 'Stagiaire développeur web' })], [offer(103)], [offer(104)]];
    const r = await syncExternalOffers({ fetchImpl: fakeAej(pages, calls), sources: ['emploi.ci'], maxPages: 10, delayMs: 0 });
    assert.equal(r.ok, true, r.error); assert.equal(r.added, 4); assert.equal(r.pages, 3);
    assert.match(calls[0], /^https:\/\/agenceemploijeunes\.ci\/opportunite\?source=emploi\.ci&page=1$/);
    assert.ok(calls.every((c) => !c.includes('www.emploi.ci')), 'emploi.ci n’est jamais interrogé directement');
    const stage = db.get<any>("SELECT * FROM opportunities WHERE external_id = 'aej:102'");
    assert.equal(stage.kind, 'stage'); assert.equal(stage.status, 'approved');
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Nouvelle opportunité%'", w.ids.stu1).n, 0);
    const list = (await s1.get('/api/opportunities?kind=emploi')).json;
    const o = list.find((x: any) => x.external_id === 'aej:101');
    assert.ok(o, 'visible des étudiants'); assert.equal(o.url, 'https://www.emploi.ci/offre-emploi-cote-ivoire/qa-lead-101');
    assert.equal(o.source, 'EmploiCI (via l’Agence Emploi Jeunes)');
  });
  test('synchronisations suivantes : seulement les nouvelles, arrêt à la première page sans nouveauté, alerte envoyée', async () => {
    const calls: string[] = [];
    const pages = [[offer(105), offer(101)], [offer(102)], [offer(103)]];
    const r = await syncExternalOffers({ fetchImpl: fakeAej(pages, calls), sources: ['emploi.ci'], maxPages: 10, delayMs: 0 });
    assert.equal(r.added, 1); assert.equal(calls.length, 2, 'la page 2 ne contient rien de neuf : on s’arrête');
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM opportunities WHERE external_id = 'aej:101'").n, 1, 'pas de doublon');
    assert.ok(db.get("SELECT 1 AS x FROM notifications WHERE user_id = ? AND title LIKE 'Nouvelle opportunité%'", w.ids.stu1), 'abonné prévenu');
  });
  test('page inattendue (protection anti-robots) : arrêt net, erreur enregistrée, rien de cassé', async () => {
    const before = db.get<any>('SELECT COUNT(*) AS n FROM opportunities').n;
    const r = await syncExternalOffers({ fetchImpl: async () => ({ status: 403, text: async () => 'Vérification de sécurité en cours' }), sources: ['emploi.ci'], delayMs: 0 });
    assert.equal(r.ok, false); assert.match(r.error!, /HTTP 403/);
    assert.equal(lastSync()!.ok, false);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM opportunities').n, before);
  });
  test('état de la synchronisation visible, déclenchement réservé aux responsables', async () => {
    const st = (await s1.get('/api/opportunities/sync')).json;
    assert.equal(st.enabled, false, 'désactivée en test'); assert.deepEqual(st.sources, ['emploi.ci']); assert.ok(st.count >= 5);
    assert.equal((await s1.post('/api/opportunities/sync')).status, 403);
  });
  test('ménage : une offre synchronisée expirée depuis plus de 30 jours disparaît, sauf si elle est en favori', async () => {
    db.run("UPDATE opportunities SET deadline = '2020-01-01' WHERE external_id IN ('aej:103', 'aej:104')");
    const fav = db.get<any>("SELECT id FROM opportunities WHERE external_id = 'aej:104'").id;
    await s1.put(`/api/opportunities/${fav}/favorite`, { on: true });
    const r = await syncExternalOffers({ fetchImpl: fakeAej([[offer(105)]]), sources: ['emploi.ci'], delayMs: 0 });
    assert.equal(r.removed, 1);
    assert.ok(!db.get("SELECT 1 AS x FROM opportunities WHERE external_id = 'aej:103'"));
    assert.ok(db.get("SELECT 1 AS x FROM opportunities WHERE external_id = 'aej:104'"));
  });
});
