import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

test.describe('Interface : navigation, affichage et animations', () => {
  test('connexion : afficher / masquer la saisie du mot de passe, sans ambiguïté pour les lecteurs d’écran', async ({ page }) => {
    await page.goto('/connexion');
    const pw = page.getByLabel('Mot de passe', { exact: true });
    await pw.fill('secret-test');
    await expect(pw).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Afficher la saisie' }).click();
    await expect(pw).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Masquer la saisie' }).click();
    await expect(pw).toHaveAttribute('type', 'password');
  });

  test('tableau de bord : « À faire maintenant » ne montre que des données réelles et chaque carte mène quelque part', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const focus = page.getByRole('region', { name: 'À faire maintenant' });
    await expect(focus).toBeVisible();
    const links = focus.locator('a.focus-item');
    expect(await links.count()).toBeGreaterThan(0);
    for (const href of await links.evaluateAll((els) => els.map((e) => e.getAttribute('href')))) expect(href).toMatch(/^\/(planning|learn\/devoirs\/\d+|chat)$/);
    await links.first().click();
    await expect(page).not.toHaveURL(/\/$/);
  });

  test('chiffres du tableau de bord : ils montent jusqu’à la vraie valeur (jamais une valeur inventée)', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const tile = page.locator('.stat-tile', { hasText: 'Messages non lus' });
    const real = await page.evaluate(async () => (await (await fetch('/api/dashboard')).json()).unreadMessages);
    await expect(tile.locator('.sr-only')).toHaveText(String(real));
    await expect(tile.locator('.tnum')).toHaveText(String(real), { timeout: 3000 });
  });

  test('barre latérale : un groupe se replie, le choix est conservé, et le groupe de la page active ne se replie jamais', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/campus');
    const toggle = page.getByRole('button', { name: 'Apprendre' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('link', { name: 'Groupes de travail' })).toBeHidden();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Apprendre' })).toHaveAttribute('aria-expanded', 'false');
    await page.goto('/learn');   // page de ce groupe : il s'ouvre de lui-même
    await expect(page.getByRole('button', { name: 'Apprendre' })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.nav-indicator')).toHaveCSS('opacity', '1');
  });

  test('téléphone : barre d’accès rapide en bas (4 pages + Menu), page active marquée, liste du planning par défaut', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const bar = page.getByRole('navigation', { name: 'Accès rapide' });
    await expect(bar.getByRole('link')).toHaveCount(4);
    await expect(bar.getByRole('link', { name: /Accueil/ })).toHaveClass(/active/);
    await bar.getByRole('link', { name: /Planning/ }).click();
    await expect(page).toHaveURL(/\/planning/);
    await expect(page.getByRole('button', { name: 'Liste', pressed: true })).toBeVisible();
    await bar.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('navigation').first()).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, vw: document.documentElement.clientWidth }));
    expect(o.sw).toBeLessThanOrEqual(o.vw + 1);
  });

  test('ordinateur : la barre d’accès rapide n’existe pas à l’écran', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    await expect(page.getByRole('navigation', { name: 'Accès rapide' })).toBeHidden();
  });

  test('thème : bascule clair / sombre, conservée, et réglage « automatique » dans le Profil', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByRole('button', { name: 'Thème sombre' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByLabel('Thème', { exact: true }).selectOption('system');
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
    expect(await page.evaluate(() => localStorage.getItem('uc-theme'))).toBeNull();
  });

  test('réglages d’affichage : taille du texte, contraste renforcé et animations réduites s’appliquent tout de suite et restent', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByLabel('Taille du texte').selectOption('large');
    await page.getByLabel('Contraste').selectOption('high');
    await page.getByLabel('Animations', { exact: true }).selectOption('reduce');
    await expect(page.locator('html')).toHaveCSS('font-size', '18px');
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
    // animations réduites : aucune animation ne dure plus d'une milliseconde
    const dur = await page.locator('.page').evaluate((el) => parseFloat(getComputedStyle(el).animationDuration));
    expect(dur).toBeLessThan(0.01);
    await page.goto('/connexion');   // page publique : réglages appliqués dès le démarrage
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  });

  test('animations normales par défaut : l’entrée de page est bien animée (et pas en mode réduit)', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/campus');
    const dur = await page.locator('.page').evaluate((el) => getComputedStyle(el).animationDuration);
    expect(dur).toBe('0.28s');
  });

  test('cartes de cours : progression réelle des devoirs rendus pour un étudiant', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/learn');
    const card = page.locator('.course-card', { has: page.locator('.course-progress') }).first();
    await expect(card).toBeVisible();
    await expect(card.getByRole('progressbar')).toBeVisible();
    await expect(card).toContainText(/\d+ \/ \d+/);
  });

  test('tableau des utilisateurs : tri par colonne annoncé aux lecteurs d’écran', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/admin');
    await page.getByRole('tab', { name: /Utilisateurs|Comptes/ }).click().catch(() => {});
    const th = page.getByRole('columnheader', { name: /Nom/ }).first();
    await expect(th).toHaveAttribute('aria-sort', 'ascending');
    await th.getByRole('button').click();
    await expect(th).toHaveAttribute('aria-sort', 'descending');
  });

  test('couleur principale : le Super Administrateur la change, elle s’applique partout (même à la connexion), un choix illisible est refusé', async ({ page, browser }) => {
    await apiLogin(page, ACCOUNTS.superadmin);
    await page.goto('/super');
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    const field = page.getByLabel('Code couleur');
    await field.fill('#FFD700');
    await expect(page.getByText(/Trop clair/)).toBeVisible();
    await field.fill('#1E5FA8');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await expect(page.getByText('Paramètres enregistrés')).toBeVisible();
    const other = await browser.newContext({ baseURL: 'http://localhost:4101' });
    const p2 = await other.newPage();
    await p2.goto('/connexion');
    await expect.poll(() => p2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-700').trim())).toBe('#1E5FA8');
    // retour à l'origine
    await page.getByLabel('Code couleur').fill('');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await expect(page.getByText('Paramètres enregistrés').last()).toBeVisible();
    await other.close();
  });
});
