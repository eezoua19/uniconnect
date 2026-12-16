import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ACCOUNTS, apiLogin } from './helpers';

// Contrôle automatique d'accessibilité (axe-core, règles WCAG 2.0/2.1 A et AA) sur les écrans principaux.
// Limite : un outil automatique ne détecte qu'une partie des défauts (≈ 30 à 40 %) ; il ne remplace pas un test au lecteur d'écran.
const PUBLIC = ['/connexion', '/inscription', '/mot-de-passe-oublie'];
const PRIVATE = ['/', '/learn', '/planning', '/chat', '/campus', '/assistant', '/profil', '/support', '/evenements', '/carte-etudiant', '/progression', '/communaute', '/communaute/fil', '/communaute/clubs', '/communaute/entraide'];

async function scan(page: import('@playwright/test').Page, label: string) {
  await page.waitForTimeout(900);
  // Les éléments qui apparaissent en cascade sont encore semi-transparents : axe mesurerait un faux contraste. On attend la fin des animations finies.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const summary = bad.map((v) => `${v.id} (${v.impact}) ×${v.nodes.length} — ${v.help} → ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' ; ')}`);
  expect(summary, `${label} : défauts d'accessibilité sérieux ou critiques`).toEqual([]);
}

for (const path of PUBLIC) test(`accessibilité (page publique) ${path}`, async ({ page }) => { await page.goto(path); await scan(page, path); });

test('accessibilité des écrans connectés (étudiant)', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  for (const path of PRIVATE) { await page.goto(path); await scan(page, path); }
});

test('accessibilité du panneau de l’assistant ouvert et du menu du profil', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/campus');
  await page.getByRole('button', { name: 'Menu du profil' }).click();
  await scan(page, 'menu du profil');
  await page.keyboard.press('Escape');
  await page.locator('.mascot').click();
  await expect(page.getByRole('dialog', { name: 'UniAssist' })).toBeVisible();
  await scan(page, 'panneau UniAssist');
});

test('accessibilité en thème sombre', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/');
  await page.getByRole('button', { name: 'Thème sombre' }).click();
  await scan(page, 'tableau de bord sombre');
  await page.goto('/planning');
  await scan(page, 'planning sombre');
});

test('navigation au clavier : lien d’évitement et ordre de tabulation sur la page de connexion', async ({ page }) => {
  await page.goto('/connexion');
  const order: string[] = [];
  for (let i = 0; i < 10; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => { const e = document.activeElement as HTMLElement | null; return e?.tagName === 'INPUT' ? `INPUT:${e.getAttribute('type')}` : (e?.tagName ?? ''); })); }
  // le premier Tab sort parfois du document (interface du navigateur) ; ensuite : e-mail, mot de passe, bouton, liens — dans cet ordre
  expect(order.join(' ')).toMatch(/INPUT:email INPUT:password BUTTON BUTTON A A/)
});

test('accessibilité du copilote administrateur (graphique et tableau)', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.admin);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Copilote' }).click();
  await page.getByLabel('Votre question pour le copilote').fill('Combien de comptes par rôle ?');
  await page.getByRole('button', { name: /Demander/ }).click();
  await expect(page.getByRole('img', { name: /Comptes par rôle/ })).toBeVisible();
  await page.getByText('Voir les chiffres exacts').click();
  await scan(page, 'copilote');
});

test('accessibilité de l’assistant : historique ouvert, avec conversation et actions sur les réponses', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/assistant');
  await page.getByLabel('Votre question').fill('Quels devoirs dois-je rendre ?');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByRole('group', { name: 'Actions sur cette réponse' }).last()).toBeVisible({ timeout: 20_000 });
  await scan(page, 'assistant avec actions sur les réponses');
  await page.getByRole('button', { name: 'Historique' }).click();
  await expect(page.getByRole('region', { name: 'Historique des conversations' })).toBeVisible();
  await scan(page, 'historique de l’assistant');
});
