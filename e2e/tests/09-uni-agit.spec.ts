import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, db, trackErrors } from './helpers';

// Uni « agit » : il PROPOSE (boutons), l'utilisateur confirme d'un clic ; il n'envoie jamais rien lui-même.
// Sans fournisseur d'IA : ce sont les règles déterministes qui proposent (les appels de fonction Gemini sont testés côté serveur
// avec un faux serveur, et à la main avec la vraie clé).
test.describe('Uni agit (propose, ne fait jamais seul)', () => {
  test('« emmène-moi à mon emploi du temps » → bouton → page du planning, élément montré par Uni', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/assistant');
    await page.getByLabel('Votre question').fill('Emmène-moi à mon emploi du temps');
    await page.getByRole('button', { name: 'Envoyer' }).click();
    const go = page.getByRole('button', { name: /Emmène-moi : Emploi du temps/ });
    await expect(go).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/assistant$/);          // rien ne bouge avant le clic
    await go.click();
    await expect(page).toHaveURL(/\/planning$/);
    await expect(page.locator('[data-uni="planning-actions"].uni-pulse')).toBeVisible({ timeout: 8_000 });
    await expect(page.locator('.mascot .mc-bubble')).toContainText('C’est ici');
    expect(errors, errors.join(' | ')).toEqual([]);
  });

  test('demande d’assistance : le formulaire s’ouvre pré-rempli mais RIEN n’est envoyé', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    const before = db('SELECT COUNT(*) AS n FROM tickets')[0].n;
    await page.goto('/assistant');
    await page.getByLabel('Votre question').fill('Fais-moi une demande pour une attestation de scolarité');
    await page.getByRole('button', { name: 'Envoyer' }).click();
    await page.getByRole('button', { name: /Préparer ma demande d’assistance/ }).click();
    await expect(page).toHaveURL(/\/support\/nouveau/);
    await expect(page.getByLabel('Objet')).toHaveValue(/attestation/i);
    expect(db('SELECT COUNT(*) AS n FROM tickets')[0].n).toBe(before);
  });

  test('objet perdu : la déclaration s’ouvre pré-remplie, rien n’est publié', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    const before = db('SELECT COUNT(*) AS n FROM lost_items')[0].n;
    await page.goto('/assistant');
    await page.getByLabel('Votre question').fill("J'ai perdu mon parapluie noir");
    await page.getByRole('button', { name: 'Envoyer' }).click();
    await page.getByRole('button', { name: /Préparer ma déclaration d’objet perdu/ }).click();
    await expect(page.getByRole('dialog', { name: 'Déclarer un objet' })).toBeVisible();
    await expect(page.getByLabel('Titre')).toHaveValue(/parapluie/i);
    expect(db('SELECT COUNT(*) AS n FROM lost_items')[0].n).toBe(before);
  });
});
