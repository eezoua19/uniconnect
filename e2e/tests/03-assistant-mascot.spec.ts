import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, expectHealthy, trackErrors } from './helpers';

// NB : ces tests n'appellent PAS Gemini (le serveur d'essai tourne sans fournisseur d'IA). Ils vérifient le comportement réel de
// l'interface et de la recherche documentaire ; la vérification avec le vrai Gemini se fait avec « npm run ai:check -w server ».
test.describe('Assistant (recherche documentaire) et navigation', () => {
  test('une question reçoit une réponse issue des vraies données, et quitter puis revenir sur la page ne plante pas', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/assistant');
    await expect(page.getByText('Recherche documentaire')).toBeVisible();
    await page.getByLabel('Votre question').fill('Quand sont mes prochains examens ?');
    await page.getByRole('button', { name: 'Envoyer' }).click();
    await expect(page.locator('main')).toContainText('Algorithmique', { timeout: 15_000 });
    for (let i = 0; i < 3; i++) {
      await page.getByRole('navigation').first().getByRole('link', { name: 'Emploi du temps', exact: true }).click();
      await expectHealthy(page, 'planning');
      await page.goBack();
      await expectHealthy(page, 'assistant après retour');
    }
    expect(errors, errors.join(' | ')).toEqual([]);
  });

  test('« interro demain » est compris ; un jour sans rien donne une réponse explicite', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/assistant');
    await page.getByLabel('Votre question').fill('Donne-moi, j’ai quelle interro après-demain ?');
    await page.getByRole('button', { name: 'Envoyer' }).click();
    await expect(page.locator('main')).toContainText(/Rien de prévu|Examen|Emploi du temps/, { timeout: 15_000 });
  });
});

test.describe('Mascotte Uni', () => {
  test('elle apparaît, se promène réellement, salue au survol et ouvre l’assistant au clic', async ({ page }) => {
    test.setTimeout(150_000);   // ses déplacements sont aléatoires : on lui laisse le temps de se mettre en marche
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const uni = page.locator('.mascot');
    await expect(uni).toBeVisible();
    await expect(uni).toHaveAccessibleName(/Ouvrir UniAssist/);
    // Elle marche vraiment : l'état « walk » apparaît et sa position change
    const x0 = (await uni.boundingBox())!.x;
    await expect(uni).toHaveAttribute('data-mood', 'walk', { timeout: 70_000 });
    await page.waitForTimeout(1500);
    const x1 = (await uni.boundingBox())!.x;
    expect(Math.abs(x1 - x0), 'la mascotte n’a pas bougé').toBeGreaterThan(20);
    // Survol : elle s'arrête et salue
    await uni.hover();
    await expect(uni).toHaveAttribute('data-mood', 'wave');
    // Clic : l'assistant s'ouvre, avec ses suggestions
    await uni.click();
    const panel = page.getByRole('dialog', { name: 'UniAssist' });
    await expect(panel).toBeVisible();
    await expect(panel.getByLabel('Votre question')).toBeVisible();
    await expect(uni).toHaveAttribute('aria-expanded', 'true');
    await panel.getByRole('button', { name: 'Fermer' }).click();
    await expect(panel).toBeHidden();
    expect(errors, errors.join(' | ')).toEqual([]);
  });

  test('la case du profil la remplace par le bouton classique, et inversement', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    const box = page.getByLabel(/Mascotte animée/);
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(page.locator('.mascot')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Ouvrir UniAssist/ })).toBeVisible();
    await page.reload();
    await expect(page.locator('.mascot')).toHaveCount(0); // réglage conservé
    await page.getByLabel(/Mascotte animée/).check();
    await expect(page.locator('.mascot')).toBeVisible();
  });
});

test.describe('Mascotte avec « réduire les animations »', () => {
  test.use({ reducedMotion: 'reduce' });
  test('elle reste immobile, sans marcher ni parler', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const uni = page.locator('.mascot');
    await expect(uni).toBeVisible();
    const x0 = (await uni.boundingBox())!.x;
    const moods = new Set<string>(); let bubbles = 0;
    for (let i = 0; i < 24; i++) { // 12 s d'observation (une marche démarre normalement en 2,5 à 7 s)
      moods.add((await uni.getAttribute('data-mood')) ?? '');
      bubbles += await page.locator('.mc-bubble').count();
      await page.waitForTimeout(500);
    }
    expect([...moods]).toEqual(['idle']);
    expect(bubbles).toBe(0);
    expect((await uni.boundingBox())!.x).toBeCloseTo(x0, 0);
    await uni.click(); // et elle ouvre toujours l'assistant
    await expect(page.getByRole('dialog', { name: 'UniAssist' })).toBeVisible();
  });
});
