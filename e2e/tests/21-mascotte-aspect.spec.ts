import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

test.describe('Aspect d’Uni (mascotte)', () => {
  test('par défaut : aspect turquoise avec toque', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/campus');
    await expect(page.locator('.mascot')).toHaveAttribute('data-skin', 'classic');
    await expect(page.locator('.mascot .mc-cap')).toHaveCount(1);
  });

  test('le choix dans le Profil change la mascotte tout de suite, avec son accessoire, et se conserve après rechargement', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByRole('radio', { name: /Ambre et lunettes/ }).check();
    await expect(page.locator('.mascot')).toHaveAttribute('data-skin', 'amber');
    await expect(page.locator('.mascot .mc-glass').first()).toBeAttached();
    await expect(page.locator('.mascot .mc-cap')).toHaveCount(0);
    await page.getByRole('radio', { name: /Ardoise et casque/ }).check();
    await expect(page.locator('.mascot .mc-cup')).toHaveCount(2);
    await page.reload();
    await expect(page.locator('.mascot')).toHaveAttribute('data-skin', 'slate');
    await expect(page.getByRole('radio', { name: /Ardoise et casque/ })).toBeChecked();
  });

  test('utilisable au clavier (flèches dans le groupe de choix) et une valeur invalide en mémoire revient à l’aspect par défaut', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByRole('radio', { name: /Turquoise et toque/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: /Ambre et lunettes/ })).toBeChecked();
    await page.evaluate(() => localStorage.setItem('uc-mascot-skin', '<script>'));
    await page.goto('/campus');
    await expect(page.locator('.mascot')).toHaveAttribute('data-skin', 'classic');
  });

  test('chaque aspect a une identité visuelle distincte (couleur de tête différente)', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await expect(page.locator('.skin-opt')).toHaveCount(4);
    const fills = await page.locator('.skin-opt .mc-head').evaluateAll((els) => els.map((e) => getComputedStyle(e).fill));
    expect(fills).toHaveLength(4);
    expect(new Set(fills).size).toBe(4);
  });

  test('l’aperçu ne dépend pas de la mascotte : désactivée, le choix reste disponible et ne plante pas', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByLabel(/Mascotte animée/).uncheck();
    await expect(page.locator('.mascot')).toHaveCount(0);
    await page.getByRole('radio', { name: /Corail et bonnet/ }).check();
    await page.getByLabel(/Mascotte animée/).check();
    await expect(page.locator('.mascot')).toHaveAttribute('data-skin', 'coral');
  });
});
