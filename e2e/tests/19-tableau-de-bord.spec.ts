import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

test.describe('Tuiles de chiffres du tableau de bord', () => {
  test('étudiant : les quatre tuiles ont la même hauteur et mènent quelque part', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const tiles = page.locator('.stat-tile');
    await expect(tiles).toHaveCount(4);
    const heights = await tiles.evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight));   // hauteur de mise en page : insensible à l'animation d'apparition
    expect(new Set(heights).size, `hauteurs : ${heights.join(', ')}`).toBe(1);
    await page.getByRole('link', { name: /Messages non lus/ }).click();
    await expect(page).toHaveURL(/\/chat/);
  });

  test('la tuile « Notifications » ouvre réellement la liste des notifications (elle ne pointait que vers la page courante)', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    await page.getByRole('button', { name: /Notifications/ }).first().click();
    await expect(page.getByRole('button', { name: /^Notifications, \d+ non lues?$/ })).toHaveAttribute('aria-expanded', 'true');
  });

  test('téléphone : tuiles sur deux colonnes, sans débordement', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    await expect(page.locator('.stat-tile').first()).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, vw: document.documentElement.clientWidth }));
    expect(o.sw).toBeLessThanOrEqual(o.vw + 1);
    const xs = await page.locator('.stat-tile').evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLElement).offsetLeft))]);
    expect(xs.length).toBe(2);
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
