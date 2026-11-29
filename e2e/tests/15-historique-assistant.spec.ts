import { test, expect, type Page } from '@playwright/test';
import { apiLogin, trackErrors } from './helpers';

// Historique de l'assistant (recherche documentaire : le serveur d'essai n'a pas de fournisseur d'IA). Compte dédié : on y efface tout l'historique.
const ME = 'etudiant7@demo.uniconnect.ci';
const OTHER = 'etudiant8@demo.uniconnect.ci';

async function ask(page: Page, q: string) {
  await page.getByLabel('Votre question').fill(q);
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText(q, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'Actions sur cette réponse' }).last()).toBeVisible({ timeout: 20_000 });
}

test('historique : conversations conservées, reprise automatique, recherche, épinglage, renommage, avis, export, suppression', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ME);
  await page.goto('/assistant');
  await ask(page, 'Question alpha : quand sont mes examens ?');
  await page.getByRole('button', { name: 'Nouvelle', exact: true }).click();
  await expect(page.getByText('Question alpha : quand sont mes examens ?', { exact: true })).toHaveCount(0);   // écran vide
  await ask(page, 'Question beta : où déclarer un objet perdu ?');

  // 1) les deux conversations figurent dans l'historique, la plus récente d'abord
  await page.getByRole('button', { name: 'Historique' }).click();
  const region = page.getByRole('region', { name: 'Historique des conversations' });
  await expect(region.getByText('Question beta', { exact: false })).toBeVisible();
  await expect(region.getByText('Question alpha', { exact: false })).toBeVisible();
  const titles = await region.locator('button.grow').allInnerTexts();
  expect(titles[0]).toContain('Question beta');

  // 2) recherche (dans le titre ET dans les messages)
  await region.getByLabel('Rechercher dans l’historique').fill('objet perdu');
  await expect(region.getByText('Question alpha')).toHaveCount(0);
  await expect(region.getByText('Question beta')).toBeVisible();
  await region.getByLabel('Rechercher dans l’historique').fill('zzzintrouvable');
  await expect(region.getByRole('status')).toContainText('Aucune conversation ne correspond');
  await region.getByLabel('Rechercher dans l’historique').fill('');

  // 3) reprise d'une ancienne conversation et poursuite dans la même
  await region.locator('button.grow', { hasText: 'Question alpha' }).click();
  await expect(page.getByText('Question alpha : quand sont mes examens ?', { exact: true })).toBeVisible();
  await expect(region).toHaveCount(0);
  await ask(page, 'Suite de alpha : et demain ?');
  await expect(page.getByText('Question alpha : quand sont mes examens ?', { exact: true })).toBeVisible();   // même fil

  // 4) la dernière conversation est retrouvée en rechargeant la page
  await page.reload();
  await expect(page.getByText('Suite de alpha : et demain ?', { exact: true })).toBeVisible();

  // 5) avis, copier, export
  await page.getByRole('button', { name: 'Réponse utile' }).last().click();
  await expect(page.getByRole('button', { name: 'Réponse utile' }).last()).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Réponse utile' }).last()).toHaveAttribute('aria-pressed', 'true');   // conservé par le serveur
  expect(await page.getByRole('link', { name: /Exporter cette conversation/ }).getAttribute('href')).toMatch(/^\/api\/assist\/conversations\/\d+\/export$/);

  // 6) épingler et renommer
  await page.getByRole('button', { name: 'Historique' }).click();
  await region.getByRole('button', { name: /Épingler « Question beta/ }).click();
  await expect(region.locator('button.grow').first()).toContainText('📌');
  await expect(region.locator('button.grow').first()).toContainText('Question beta');
  await region.getByRole('button', { name: /Renommer « Question beta/ }).click();
  await region.getByLabel('Nouveau titre').fill('Objets perdus');
  await region.getByLabel('Nouveau titre').press('Enter');
  await expect(region.getByText('Objets perdus', { exact: false }).first()).toBeVisible();

  // 7) supprimer une conversation puis tout effacer
  await region.getByRole('button', { name: /Supprimer « Objets perdus/ }).click();
  await expect(region.getByText('Objets perdus')).toHaveCount(0);
  page.once('dialog', (d) => void d.accept());
  await region.getByRole('button', { name: 'Effacer tout l’historique' }).click();
  await expect(region.getByRole('status')).toContainText('Aucune conversation pour le moment');
  expect(errors, errors.join(' | ')).toEqual([]);
});

test('sur un appareil partagé, un autre compte ne retrouve ni la conversation ni son historique', async ({ page }) => {
  await apiLogin(page, ME);
  await page.goto('/assistant');
  await ask(page, 'Question privée de sept');
  // même navigateur, autre compte (la clé de reprise est propre à chaque compte)
  await page.request.post('/api/auth/logout');
  await apiLogin(page, OTHER);
  await page.goto('/assistant');
  await expect(page.getByText('Question privée de sept')).toHaveCount(0);
  await page.getByRole('button', { name: 'Historique' }).click();
  await expect(page.getByRole('region', { name: 'Historique des conversations' }).getByRole('status')).toContainText('Aucune conversation pour le moment');
});
