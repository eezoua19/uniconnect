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
const pay = { operator: 'orange', phone: '07 00 00 00 01', reference: 'mp240101.1234' };
let payId: number, listingId: number;

describe('Marketplace — activation payante et annonces', () => {
  test('sans réglage des numéros, aucun paiement n’est accepté', async () => {
    const c = await seller.get('/api/market/config');
    assert.equal(c.json.configured, false);
    assert.equal(c.json.me.status, 'none');
    assert.equal((await seller.post('/api/market/payments', pay)).status, 409);
  });
  test('les numéros de paiement sont réservés au Super Administrateur avec mot de passe reconfirmé', async () => {
    const body = { fee: 2000, duration_days: 30, payee: 'CERAP', numbers: { orange: '+225 07 08 09 10 11', mtn: '', moov: '', wave: '0102030405' } };
    assert.equal((await admin.req('PUT', '/api/market/config', body)).status, 403);
    db.run('UPDATE sessions SET reauth_at = NULL');
    assert.equal((await root.req('PUT', '/api/market/config', body)).status, 428);
    db.run('UPDATE sessions SET reauth_at = ?', new Date().toISOString());
    const ok = await root.req('PUT', '/api/market/config', body);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.numbers.orange, '0708091011');
    assert.equal(ok.json.configured, true);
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
