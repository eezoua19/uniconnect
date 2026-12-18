import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World, type Client } from './helpers.ts';

let w: World;
let seller: Client, buyer: Client, admin: Client, root: Client, teacher: Client;
before(async () => {
  w = await boot();
  seller = await as(w, 'stu1'); buyer = await as(w, 'stu2'); admin = await as(w, 'admin', true); root = await as(w, 'super', true); teacher = await as(w, 'teacher');
});
after(async () => { await w.close(); });

const listing = { kind: 'product', title: 'Livre d’algorithmique', description: 'Très bon état, annoté au crayon.', category: 'Livres et cours', price: 3500 };
const pay = { operator: 'orange', phone: '07 00 00 00 01', reference: 'mp240101.1234', fee: 2000 };
let payId: number, listingId: number;

describe('Marketplace — activation payante et annonces', () => {
  test('sans réglage des numéros, aucun paiement n’est accepté', async () => {
    const c = await seller.get('/api/market/config');
    assert.equal(c.json.configured, false);
    assert.equal(c.json.me.status, 'none');
    assert.equal((await seller.post('/api/market/payments', pay)).status, 409);
  });
  test('l’administration règle frais, numéros et consignes, avec mot de passe reconfirmé ; un étudiant ne le peut pas', async () => {
    const body = { fee: 2000, duration_days: 30, payee: 'CERAP', instructions: '', numbers: { orange: '+225 07 08 09 10 11', mtn: '', moov: '', wave: '0102030405' } };
    assert.equal((await buyer.req('PUT', '/api/market/config', body)).status, 403);
    db.run('UPDATE sessions SET reauth_at = NULL');
    assert.equal((await admin.req('PUT', '/api/market/config', body)).status, 428);
    db.run('UPDATE sessions SET reauth_at = ?', new Date().toISOString());
    const ok = await admin.req('PUT', '/api/market/config', body);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.numbers.orange, '0708091011');
    assert.equal(ok.json.configured, true);
    assert.match(ok.json.instructions, /code secret/);   // consignes par défaut tant que l'administration n'a rien écrit
  });
  test('numéros : préfixe cohérent avec l’opérateur, bénéficiaire obligatoire, rien d’inventé', async () => {
    const base = { fee: 2000, duration_days: 30, payee: 'CERAP', instructions: '', numbers: { orange: '0708091011', mtn: '', moov: '', wave: '' } };
    const put = (patch: any) => admin.req('PUT', '/api/market/config', { ...base, ...patch, numbers: { ...base.numbers, ...(patch.numbers ?? {}) } });
    const wrongPrefix = await put({ numbers: { orange: '0501020304' } });
    assert.equal(wrongPrefix.status, 422); assert.ok(wrongPrefix.json.error.details['numbers.orange']);
    assert.equal((await put({ numbers: { mtn: '0701020304' } })).status, 422);
    assert.equal((await put({ numbers: { moov: '0101020304' } })).status, 200);
    assert.equal((await put({ numbers: { orange: '0912345678' } })).status, 200);   // 07, 08 et 09 : Orange
    assert.equal((await put({ numbers: { orange: '12345' } })).status, 422);
    assert.equal((await put({ payee: '' })).status, 422);
    assert.equal((await put({ numbers: { orange: '', wave: '' , moov: '' } })).status, 422);   // frais sans aucun numéro
    assert.equal((await put({ fee: 0, payee: '', numbers: { orange: '', moov: '' } })).status, 200);   // tout désactiver est permis
    assert.equal((await put({ numbers: { orange: '0708091011', wave: '0102030405', moov: '' } })).status, 200);
  });
  test('modifier les réglages est journalisé (numéros masqués) et prévient les autres responsables', async () => {
    const before = db.all("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Réglages de paiement%'")[0].n;
    const r = await admin.req('PUT', '/api/market/config', { fee: 2500, duration_days: 30, payee: 'CERAP', instructions: 'Payez avant midi.', numbers: { orange: '0708091011', mtn: '', moov: '', wave: '0102030405' } });
    assert.equal(r.status, 200); assert.equal(r.json.instructions, 'Payez avant midi.');
    const log = db.all("SELECT details FROM audit_logs WHERE action = 'market.config_changed' ORDER BY id DESC LIMIT 1")[0];
    assert.ok(log); assert.doesNotMatch(String(log.details), /0708091011/);
    assert.ok(db.all("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Réglages de paiement%'")[0].n > before);
    assert.equal((await root.req('PUT', '/api/market/config', { fee: 2000, duration_days: 30, payee: 'CERAP', instructions: '', numbers: { orange: '0708091011', mtn: '', moov: '', wave: '0102030405' } })).status, 200);   // le super administrateur le peut aussi
    assert.equal((await buyer.get('/api/market/config')).json.last_change, null);   // l'historique n'est montré qu'à l'administration
    assert.equal((await admin.get('/api/market/config')).json.can_configure, true);
  });
  test('un compte non activé ne peut pas publier', async () => {
    assert.equal((await seller.post('/api/market/listings', listing)).status, 403);
  });
  test('seul un étudiant déclare un paiement, et une référence ne sert qu’une fois', async () => {
    assert.equal((await teacher.post('/api/market/payments', pay)).status, 403);
    assert.equal((await seller.post('/api/market/payments', { ...pay, operator: 'mtn' })).status, 400);
    const r = await seller.post('/api/market/payments', pay);
    assert.equal(r.status, 201); payId = r.json.id;
    assert.equal((await seller.post('/api/market/payments', { ...pay, reference: 'AUTRE-123' })).status, 409);
    assert.equal((await buyer.post('/api/market/payments', pay)).status, 409);
    assert.equal((await seller.get('/api/market/config')).json.me.status, 'pending');
  });
  test('la déclaration seule n’active rien ; un étudiant ne peut pas valider', async () => {
    assert.equal((await seller.post('/api/market/listings', listing)).status, 403);
    assert.equal((await seller.post(`/api/market/payments/${payId}/decide`, { action: 'approve' })).status, 403);
    assert.equal((await buyer.get('/api/market/payments')).status, 403);
  });
  test('l’administrateur valide : le vendeur est activé pour la durée prévue et peut publier', async () => {
    const r = await admin.post(`/api/market/payments/${payId}/decide`, { action: 'approve' });
    assert.equal(r.status, 200);
    const days = (Date.parse(r.json.expires_at) - Date.now()) / 86400_000;
    assert.ok(days > 29.9 && days <= 30);
    assert.equal((await admin.post(`/api/market/payments/${payId}/decide`, { action: 'approve' })).status, 409);
    const p = await seller.post('/api/market/listings', listing);
    assert.equal(p.status, 201); listingId = p.json.id;
    assert.deepEqual((await buyer.get('/api/market/listings')).json.map((l: any) => l.id), [listingId]);
  });
  test('chacun ne modifie que ses annonces ; l’acheteur contacte par la messagerie', async () => {
    assert.equal((await buyer.req('PATCH', `/api/market/listings/${listingId}`, { price: 1 })).status, 403);
    assert.equal((await buyer.post(`/api/market/listings/${listingId}/status`, { status: 'sold' })).status, 403);
    assert.equal((await seller.req('PATCH', `/api/market/listings/${listingId}`, { price: 3000 })).status, 200);
    const d = (await buyer.get(`/api/market/listings/${listingId}`)).json;
    assert.equal(d.price, 3000);
    assert.equal(d.title, listing.title);
    assert.ok((await buyer.post(`/api/market/listings/${listingId}/contact`, {})).json.conversation_id);
  });
  test('une activation expirée masque les annonces', async () => {
    db.run('UPDATE market_payments SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), payId);
    assert.equal((await buyer.get('/api/market/listings')).json.length, 0);
    assert.equal((await buyer.get(`/api/market/listings/${listingId}`)).status, 404);
    assert.equal((await seller.get('/api/market/config')).json.me.status, 'expired');
    db.run('UPDATE market_payments SET expires_at = ? WHERE id = ?', new Date(Date.now() + 86400_000).toISOString(), payId);
  });
  test('la modération retire une annonce, que le vendeur ne peut pas remettre', async () => {
    assert.equal((await buyer.post(`/api/market/listings/${listingId}/report`, { reason: 'Contenu trompeur' })).status, 200);
    assert.equal((await admin.post(`/api/market/listings/${listingId}/remove`, { reason: 'Annonce trompeuse' })).status, 200);
    assert.equal((await buyer.get('/api/market/listings')).json.length, 0);
    assert.equal((await seller.post(`/api/market/listings/${listingId}/status`, { status: 'active' })).status, 403);
  });
});

describe('Marketplace — forfaits, liens de paiement et profil vendeur', () => {
  const cfg = (patch: any = {}) => ({
    plans: [{ label: 'Mensuel', fee: 2000, days: 30 }, { label: 'Trimestriel', fee: 5000, days: 90 }],
    payee: 'CERAP', instructions: '', numbers: { orange: '0708091011', mtn: '', moov: '', wave: '' },
    links: { orange: '', mtn: '', moov: '', wave: 'https://pay.wave.com/m/M_ci_test/c/ci/?amount={montant}' }, ...patch,
  });
  const put = (b: any) => admin.req('PUT', '/api/market/config', b);
  test('plusieurs forfaits et un lien Wave avec le montant', async () => {
    db.run('UPDATE sessions SET reauth_at = ?', new Date().toISOString());
    const r = await put(cfg());
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.plans.map((p: any) => [p.id, p.label, p.fee, p.days]), [['p1', 'Mensuel', 2000, 30], ['p2', 'Trimestriel', 5000, 90]]);
    assert.deepEqual(r.json.operators, ['orange', 'wave']);   // Wave est proposé par son lien seul, sans numéro
    assert.match(r.json.links.wave, /amount=\{montant\}/);
    assert.deepEqual((await buyer.get('/api/market/config')).json.plans.length, 2);
  });
  test('liens refusés : http, identifiants, adresse IP, texte quelconque', async () => {
    for (const bad of ['http://pay.wave.com/x', 'https://user:pw@pay.wave.com/x', 'https://192.168.0.1/pay', 'https://localhost/pay', 'pay.wave.com', 'javascript:alert(1)']) {
      const r = await put(cfg({ links: { orange: '', mtn: '', moov: '', wave: bad } }));
      assert.equal(r.status, 422, bad); assert.ok(r.json.error.details['links.wave'], bad);
    }
  });
  test('forfaits : prix minimum, noms uniques, quatre au plus', async () => {
    const plan = (label: string, fee: number) => ({ label, fee, days: 30 });
    assert.equal((await put(cfg({ plans: [plan('A', 50)] }))).status, 422);
    assert.equal((await put(cfg({ plans: [plan('A', 1000), plan('a', 2000)] }))).status, 422);
    assert.equal((await put(cfg({ plans: ['A', 'B', 'C', 'D', 'E'].map((l) => plan(l, 1000)) }))).status, 422);
    assert.equal((await put(cfg({ plans: [] }))).status, 200);   // aucun forfait : paiement désactivé
    assert.equal((await buyer.get('/api/market/config')).json.configured, false);
    assert.equal((await put(cfg())).status, 200);
  });
  test('le paiement suit le forfait choisi, et refuse un moyen non proposé', async () => {
    const t = await as(w, 'stu3');
    const base = { phone: '0700000003', reference: 'FORF-0001', fee: 5000 };
    assert.equal((await t.post('/api/market/payments', { ...base, operator: 'orange' })).status, 400);   // plusieurs forfaits : il faut choisir
    assert.equal((await t.post('/api/market/payments', { ...base, operator: 'orange', plan: 'p9' })).status, 400);
    assert.equal((await t.post('/api/market/payments', { ...base, operator: 'mtn', plan: 'p2' })).status, 400);   // MTN non proposé
    const stale = await t.post('/api/market/payments', { ...base, fee: 3000, operator: 'wave', plan: 'p2' });   // l'étudiant a vu un autre prix
    assert.equal(stale.status, 409); assert.equal(stale.json.error.code, 'plan_changed');
    assert.equal((await t.post('/api/market/payments', { phone: base.phone, reference: base.reference, operator: 'wave', plan: 'p2' })).status, 422);   // le prix vu est obligatoire
    const r = await t.post('/api/market/payments', { ...base, operator: 'wave', plan: 'p2' });
    assert.equal(r.status, 201);
    const row = db.all('SELECT amount, duration_days FROM market_payments WHERE id = ?', r.json.id)[0];
    assert.deepEqual([row.amount, row.duration_days], [5000, 90]);
    assert.equal((await admin.post('/api/market/payments/' + r.json.id + '/decide', { action: 'approve' })).status, 200);
    const l = await t.post('/api/market/listings', { kind: 'service', title: 'Cours d’anglais', description: 'Soutien en anglais, niveau licence.', category: 'Cours particuliers', price: '' });
    assert.equal(l.status, 201);
  });
  test('profil vendeur : annonces visibles, rien de personnel, masqué si le vendeur n’est plus actif', async () => {
    const t = await as(w, 'stu3');
    const me = (await t.get('/api/market/sellers/' + w.ids.stu3)).json;
    assert.equal(me.mine, true); assert.equal(me.listings.length, 1);
    const seen = (await buyer.get('/api/market/sellers/' + w.ids.stu3)).json;
    assert.equal(seen.first_name, 'Stu3'); assert.equal(seen.listings[0].title, 'Cours d’anglais');
    for (const k of ['email', 'phone', 'matricule', 'password_hash']) assert.equal(k in seen, false, k);
    assert.ok(seen.member_since);
    db.run("UPDATE market_payments SET status = 'revoked' WHERE user_id = ?", w.ids.stu3);
    assert.equal((await buyer.get('/api/market/sellers/' + w.ids.stu3)).status, 404);
    assert.equal((await admin.get('/api/market/sellers/' + w.ids.stu3)).status, 200);   // la modération voit toujours
    assert.equal((await buyer.get('/api/market/sellers/999999')).status, 404);
  });
  test('désactiver un vendeur annule toutes ses activations en cours, pas seulement la ligne cliquée', async () => {
    const t = await as(w, 'stu3');
    db.run("UPDATE market_payments SET status = 'approved', expires_at = ? WHERE user_id = ?", new Date(Date.now() + 86400_000).toISOString(), w.ids.stu3);
    const second = await t.post('/api/market/payments', { operator: 'orange', phone: '0700000003', reference: 'FORF-0002', fee: 2000, plan: 'p1' });
    assert.equal(second.status, 201);
    assert.equal((await admin.post('/api/market/payments/' + second.json.id + '/decide', { action: 'approve' })).status, 200);
    assert.equal((await buyer.get('/api/market/sellers/' + w.ids.stu3)).status, 200);   // deux activations en cours
    assert.equal((await admin.post('/api/market/payments/' + second.json.id + '/decide', { action: 'revoke', note: 'Annonces trompeuses' })).status, 200);
    assert.equal((await t.get('/api/market/config')).json.me.status, 'revoked');
    assert.equal((await buyer.get('/api/market/sellers/' + w.ids.stu3)).status, 404);   // plus aucune activation valable
  });
  test('un PUT sans forfaits ni frais est refusé au lieu d’effacer les forfaits', async () => {
    db.run('UPDATE sessions SET reauth_at = ?', new Date().toISOString());
    const r = await admin.req('PUT', '/api/market/config', { payee: 'CERAP', numbers: { orange: '0708091011', mtn: '', moov: '', wave: '' } });
    assert.equal(r.status, 422); assert.ok(r.json.error.details.plans);
    assert.equal((await buyer.get('/api/market/config')).json.plans.length, 2);
  });
});
