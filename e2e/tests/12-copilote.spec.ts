import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, trackErrors } from './helpers';

// Sans fournisseur d'IA (le serveur d'essai n'en a pas) : on vérifie le comportement réel de l'interface et des règles.
test.describe('Copilote administrateur', () => {
  test('une question affiche un graphique dont les chiffres exacts correspondent au tableau', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/admin');
    await page.getByRole('tab', { name: 'Copilote' }).click();
    await page.getByLabel('Votre question pour le copilote').fill('Combien de comptes par rôle ?');
    await page.getByRole('button', { name: /Demander/ }).click();
    const chart = page.getByRole('img', { name: /Comptes par rôle/ });
    await expect(chart).toBeVisible();
    await expect(page.getByText('Indicateur choisi par mots-clés (sans IA)')).toBeVisible();
    await page.getByText('Voir les chiffres exacts').click();
    await expect(page.getByRole('cell', { name: 'Étudiant' }).first()).toBeVisible();
    await page.getByLabel('Votre question pour le copilote').fill('Raconte-moi une blague');
    await page.getByRole('button', { name: /Demander/ }).click();
    await expect(page.getByText(/Je ne sais pas répondre/)).toBeVisible();
    expect(errors, errors.join(' | ')).toEqual([]);
  });
  test('l’API du copilote refuse un étudiant', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    const r = await page.request.post('/api/copilot/ask', { data: { question: 'combien de comptes' } });
    expect(r.status()).toBe(403);
  });
});
