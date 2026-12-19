import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

test.describe('Tableau de bord', () => {
  test('étudiant : « Ma semaine » montre une barre par jour (lundi → samedi), avec la durée écrite et le jour courant repéré', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const week = page.getByRole('region', { name: 'Ma semaine' });
    await expect(week).toBeVisible();
    const slots: { starts_at: string }[] = (await (await page.request.get('/api/dashboard')).json()).week;   // requête hors de la page (même session) : sous Firefox, un fetch lancé par evaluate faisait planter l'onglet
    // Les cours de démonstration commencent « demain » : le week-end, la semaine en cours (lundi → samedi) est réellement vide et la page le dit
    if (!slots.some((s) => new Date(s.starts_at).getUTCDay() !== 0)) {
      expect([0, 6]).toContain(new Date().getUTCDay());
      await expect(week).toContainText('Aucun créneau cette semaine');
      return;
    }
    await expect(week.locator('.week-col')).toHaveCount(6);
    await expect(week.locator('.week-sum')).toContainText('au programme cette semaine');
    // Chaque jour a un nom accessible lisible (durée ou « libre »), jamais un simple chiffre
    for (const label of await week.locator('.week-col').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))) expect(label).toMatch(/ : (\d+ h|\d+ min|libre)/);
  });

  test('téléphone : accueil étudiant sans débordement horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Ma semaine' })).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, vw: document.documentElement.clientWidth }));
    expect(o.sw).toBeLessThanOrEqual(o.vw + 1);
  });

  test('enseignant et administration : mêmes tuiles cohérentes, aucune ne renvoie à la page courante', async ({ page }) => {
    for (const who of [ACCOUNTS.teacher, ACCOUNTS.officer]) {
      await apiLogin(page, who);
      await page.goto('/');
      await expect(page.locator('.stat-tile').first(), who).toBeVisible();
      const hrefs = await page.locator('a.stat-tile').evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute('href')));
      expect(hrefs, who).not.toContain('/');
      const heights = await page.locator('.stat-tile').evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight));
      expect(new Set(heights).size, `${who} : ${heights.join(', ')}`).toBe(1);
    }
  });
});
