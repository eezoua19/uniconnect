import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, db, trackErrors } from './helpers';

// UniCommunauté : annuaire, clubs, entraide, du point de vue d'un étudiant.
test.describe('Communauté', () => {
  test('annuaire : des camarades avec leurs compétences, filtre par compétence, profil sans e-mail ni matricule', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/communaute');
    await expect(page.getByRole('heading', { name: 'Connecte-toi au campus' })).toBeVisible();
    await expect(page.locator('.person-card').first()).toBeVisible();
    await page.getByRole('textbox', { name: 'Compétence' }).fill('SQL');
    await expect(page.locator('.person-card')).toHaveCount(1);
    await page.locator('.person-card .person-link').first().click();
    await expect(page.getByRole('heading', { name: 'Compétences' })).toBeVisible();
    const body = await page.locator('main').innerText();
    expect(body).not.toMatch(/@demo\.uniconnect\.ci|SIL20\d\d\d{3}/);
    expect(errors).toEqual([]);
  });

  test('clubs : rejoindre puis quitter un club', async ({ page }) => {
    await apiLogin(page, 'etudiant5@demo.uniconnect.ci');
    await page.goto('/communaute/clubs');
    await page.getByRole('link', { name: /Club Tech CERAP/ }).click();
    await page.getByRole('button', { name: 'Rejoindre' }).click();
    await expect(page.getByRole('button', { name: 'Quitter le club' })).toBeVisible();
    await page.getByRole('button', { name: 'Quitter le club' }).click();
    await expect(page.getByRole('button', { name: 'Rejoindre' })).toBeVisible();
  });

  test('entraide : publier une demande d’aide, la voir dans la liste, la fermer', async ({ page }) => {
    await apiLogin(page, 'etudiant6@demo.uniconnect.ci');
    await page.goto('/communaute/entraide');
    await page.getByRole('button', { name: /Je cherche de l’aide/ }).click();
    await page.getByLabel('Sur quoi ?').fill('Sous-réseaux IPv4 (e2e)');
    await page.getByRole('button', { name: 'Publier' }).click();
    await expect(page.getByRole('heading', { name: 'Sous-réseaux IPv4 (e2e)' })).toBeVisible();
    expect(db("SELECT status FROM help_posts WHERE topic = 'Sous-réseaux IPv4 (e2e)'")[0].status).toBe('open');
    await page.getByLabel('Mes annonces').check();
    await page.getByRole('button', { name: 'Fermer' }).first().click();
    await expect.poll(() => db("SELECT status FROM help_posts WHERE topic = 'Sous-réseaux IPv4 (e2e)'")[0].status).toBe('closed');
  });

  test('téléphone : annuaire sans débordement horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/communaute');
    await expect(page.locator('.person-card').first()).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, vw: document.documentElement.clientWidth }));
    expect(o.sw).toBeLessThanOrEqual(o.vw + 1);
  });

  test('personnel : « Annuaire » au lieu de « Camarades », texte au vouvoiement', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.teacher);
    await page.goto('/communaute');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Annuaire' })).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Camarades' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('La vie du campus');
    await expect(page.getByRole('tab', { name: 'Annuaire' })).toBeVisible();
  });
});

test('fil du campus : nouveaux clubs et entraide, filtrables par type', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/communaute/fil');
  await expect(page.locator('.feed-item').first()).toBeVisible();
  await page.getByRole('button', { name: 'Nouveau club' }).click();
  await expect(page.locator('.feed-item[data-tone="green"]').first()).toBeVisible();
  expect(await page.locator('.feed-item:not([data-tone="green"])').count()).toBe(0);
  await page.locator('.feed-item .feed-card').first().click();
  await expect(page).toHaveURL(/\/communaute\/clubs\/\d+/);
});
