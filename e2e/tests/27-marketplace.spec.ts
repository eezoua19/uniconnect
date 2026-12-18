import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, db, expectHealthy } from './helpers';

// Parcours réel : réglage des numéros, paiement déclaré par l’étudiant, validation par l’administration, publication, consultation.
const BASE = 'http://localhost:4101';
const H = { origin: BASE };

test('marketplace : activation du vendeur puis annonce visible par un autre étudiant', async ({ browser }) => {
  const open = async (email: string) => {
    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
    await apiLogin(page, email);
    return page;
  };
  const root = await open(ACCOUNTS.superadmin);
  await root.goto('/marketplace/admin');
  await root.getByLabel('Frais d’activation (FCFA)').fill('2000');
  await root.getByLabel('Nom du bénéficiaire').fill('CERAP Test');
  await root.getByLabel('Numéro Orange Money').fill('07 08 09 10 11');
  await root.getByLabel('Consignes pour les étudiants').fill('Payez avant midi.');
  await root.getByRole('button', { name: 'Enregistrer' }).click();
  // Selon l'ancienneté de la session, le serveur demande (428) de reconfirmer le mot de passe : on attend l'un ou l'autre résultat
  const reauth = root.getByRole('dialog', { name: 'Confirmer votre identité' });
  const saved = root.getByText('Réglages enregistrés');
  await expect(reauth.or(saved)).toBeVisible();
  if (await reauth.isVisible()) {
    await reauth.getByLabel('Mot de passe').fill('UniConnect2026!');
    await reauth.getByRole('button', { name: 'Confirmer' }).click();
  }
  await expect(root.getByText('Réglages enregistrés')).toBeVisible();

  const seller = await open(ACCOUNTS.student);
  await seller.goto('/marketplace/vendre');
  await expect(seller.getByText('Payez avant midi.')).toBeVisible();   // consigne de l’administration
  await expect(seller.getByText('0708091011')).toBeVisible();
  await seller.getByLabel('Numéro qui a payé').fill('0700000001');
  await seller.getByLabel('Référence de la transaction').fill('OM-E2E-0001');
  await seller.getByRole('button', { name: /J’ai payé/ }).click();
  await expect(seller.getByText('Votre paiement est en cours de vérification')).toBeVisible();

  await root.reload();
  root.once('dialog', (d) => d.accept());
  await root.getByRole('button', { name: 'Activer' }).click();
  await expect(root.getByText('Décision enregistrée')).toBeVisible();

  await seller.reload();
  await seller.getByRole('button', { name: 'Nouvelle annonce' }).click();
  const dialog = seller.getByRole('dialog', { name: 'Nouvelle annonce' });
  await dialog.getByLabel('Titre').fill('Calculatrice scientifique');
  await dialog.getByLabel('Description').fill('En bon état, avec ses piles neuves.');
  await dialog.getByLabel('Prix en FCFA').fill('6500');
  await dialog.getByRole('button', { name: 'Publier' }).click();
  await expect(seller.getByText('Annonce enregistrée')).toBeVisible();

  const buyer = await open('etudiant2@demo.uniconnect.ci');
  await buyer.setViewportSize({ width: 360, height: 740 });
  await buyer.goto('/marketplace');
  await expect(buyer.getByRole('heading', { name: 'Calculatrice scientifique' })).toBeVisible();
  await expectHealthy(buyer, 'marketplace');
  expect(await buyer.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await buyer.getByRole('heading', { name: 'Calculatrice scientifique' }).getByRole('link').click();
  await buyer.getByRole('button', { name: 'Écrire au vendeur' }).click();
  await expect(buyer).toHaveURL(/\/chat\/\d+/);

  const id = db<{ id: number }>("SELECT id FROM market_listings WHERE title = 'Calculatrice scientifique'")[0].id;
  const forbidden = await buyer.request.patch(`/api/market/listings/${id}`, { data: { price: 1 }, headers: H });
  expect(forbidden.status()).toBe(403);
});
