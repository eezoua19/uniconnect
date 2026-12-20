import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ACCOUNTS, BASE, PASSWORD, apiLogin, trackErrors } from './helpers';

/** Pré-inscription : fermée par défaut, ouverte par l'administration (mot de passe reconfirmé), dépôt public, suivi, traitement par la scolarité. */
test.use({ viewport: { width: 1280, height: 900 } });

async function as(browser: Browser, email: string) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage(); await apiLogin(page, email); return { ctx, page };
}
async function a11y(page: Page, label: string) {
  await page.waitForTimeout(900);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ×${v.nodes.length}`), `${label} : accessibilité`).toEqual([]);
}

test('parcours complet : fermée, ouverture, dépôt, suivi, décision', async ({ browser, page }) => {
  const errors = trackErrors(page);
  // 1) fermée par défaut
  await page.goto('/pre-inscription');
  await expect(page.getByText(/ne sont pas ouvertes pour le moment/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Envoyer ma demande' })).toHaveCount(0);

  // 2) le super administrateur ouvre (confirmation du mot de passe demandée)
  const root = await as(browser, ACCOUNTS.superadmin);
  await root.page.goto('/admin/pre-inscriptions');
  await a11y(root.page, 'administration des pré-inscriptions');
  await root.page.getByRole('button', { name: 'Ouvrir les pré-inscriptions' }).click();
  const reauth = root.page.getByRole('dialog', { name: 'Confirmer votre identité' });
  await expect(reauth).toBeVisible();
  await reauth.getByLabel('Mot de passe').fill(PASSWORD);
  await reauth.getByRole('button', { name: 'Confirmer' }).click();
  await expect(root.page.getByText('Ouvertes au public')).toBeVisible();

  // 3) dépôt public
  await page.goto('/pre-inscription');
  await a11y(page, 'formulaire de pré-inscription');
  const email = `futur.${Math.random().toString(36).slice(2, 7)}@example.com`;
  await page.getByLabel('Prénom').fill('Awa');
  await page.getByLabel('Nom', { exact: true }).fill('Kouassi');
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Filière souhaitée').selectOption({ index: 1 });
  await page.getByLabel('Niveau souhaité').selectOption({ index: 1 });
  await page.waitForTimeout(2200);   // un robot soumet en moins de 2 s
  await page.getByRole('button', { name: 'Envoyer ma demande' }).click();
  await expect(page.getByText('Cochez la case pour envoyer votre demande')).toBeVisible();   // consentement obligatoire
  await page.getByLabel(/J’accepte que ces informations/).check();
  await page.getByRole('button', { name: 'Envoyer ma demande' }).click();
  const code = (await page.getByTestId('prereg-code').innerText()).trim();
  expect(code).toMatch(/^PRE-[A-Z0-9]{8}$/);

  // 4) suivi public : bon code + mauvaise adresse = refus ; bon couple = « Reçue »
  await page.goto('/pre-inscription/suivi');
  await page.getByLabel('Code de dossier').fill(code);
  await page.getByLabel('Adresse e-mail').fill('autre@example.com');
  await page.getByRole('button', { name: 'Voir l’état de ma demande' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Aucun dossier' })).toBeVisible();
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByRole('button', { name: 'Voir l’état de ma demande' }).click();
  await expect(page.getByRole('region', { name: 'État du dossier' })).toContainText('Reçue');

  // 5) la scolarité traite le dossier
  const staff = await as(browser, ACCOUNTS.officer);
  await staff.page.goto('/admin/pre-inscriptions');
  const card = staff.page.getByRole('article', { name: `Dossier ${code}` });
  await expect(card).toBeVisible();
  await card.getByLabel('Statut').selectOption('accepted');
  await card.getByLabel(/Message pour la personne/).fill('Présentez-vous à la scolarité avec une pièce d’identité.');
  await card.getByLabel(/Note interne/).fill('Dossier vérifié');
  await card.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(staff.page.getByText('Dossier mis à jour')).toBeVisible();

  // 6) la personne voit la décision et le message, jamais la note interne
  await page.getByRole('button', { name: 'Voir l’état de ma demande' }).click();
  const region = page.getByRole('region', { name: 'État du dossier' });
  await expect(region).toContainText('Acceptée');
  await expect(region).toContainText('Présentez-vous à la scolarité');
  await expect(region).not.toContainText('Dossier vérifié');
  expect(errors.filter((e) => !/favicon/i.test(e))).toEqual([]);
  await root.ctx.close(); await staff.ctx.close();
});
