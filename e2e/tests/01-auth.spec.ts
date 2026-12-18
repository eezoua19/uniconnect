import { test, expect } from '@playwright/test';
import { ACCOUNTS, PASSWORD, expectHealthy } from './helpers';

test.describe('Connexion', () => {
  test('un mauvais mot de passe affiche une erreur, sans révéler si le compte existe', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByLabel('Adresse e-mail').fill(ACCOUNTS.student);
    await page.getByLabel('Mot de passe').fill('Mauvais-mot-de-passe-1');
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    const bad = await page.getByRole('alert').innerText();
    await page.getByLabel('Adresse e-mail').fill('inconnu@demo.uniconnect.ci');
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(bad); // message strictement identique
    await expect(page).toHaveURL(/\/connexion/);
  });

  test('un étudiant se connecte par le formulaire, voit son tableau de bord, puis se déconnecte', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByLabel('Adresse e-mail').fill(ACCOUNTS.student);
    await page.getByLabel('Mot de passe').fill(PASSWORD);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Salut .+ !/);
    await page.getByRole('button', { name: 'Plus tard' }).click({ timeout: 4000 }).catch(() => undefined);   // proposition Face ID / empreinte (étudiant, première connexion)
    await expectHealthy(page, 'tableau de bord');
    await page.getByRole('button', { name: 'Menu du profil' }).click();
    await page.getByRole('menuitem', { name: 'Se déconnecter' }).click();
    await expect(page).toHaveURL(/\/connexion/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/connexion/); // la session est bien fermée
  });

  test('une page protégée renvoie vers la connexion quand on n’est pas connecté', async ({ page }) => {
    for (const path of ['/assistant', '/planning', '/admin', '/profil']) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/connexion/);
    }
  });
});
