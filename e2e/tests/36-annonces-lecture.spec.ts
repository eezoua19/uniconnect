import { test, expect, type Browser } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, trackErrors } from './helpers';

/**
 * Publications : confirmation de lecture « J'ai lu », suivi nominatif et relance côté communication,
 * et mur d'annonces du tableau de bord (la publication épinglée reste en tête).
 */
test.use({ viewport: { width: 1280, height: 900 } });

async function as(browser: Browser, email: string) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await apiLogin(page, email);
  return { ctx, page };
}

test('une publication à confirmer : le mur la montre, l’étudiant confirme, la communication suit et relance', async ({ browser }) => {
  const title = `Rentrée universitaire ${Math.random().toString(36).slice(2, 7)}`;

  // 1) La communication publie (épinglée, confirmation demandée)
  const staff = await as(browser, ACCOUNTS.communication);
  const errors = trackErrors(staff.page);
  await staff.page.goto('/campus');
  await staff.page.getByRole('button', { name: 'Publier', exact: true }).click();
  const dlg = staff.page.getByRole('dialog', { name: /Nouvelle publication/ });
  await dlg.getByLabel('Titre').fill(title);
  await dlg.getByLabel('Contenu').fill('Bienvenue à toutes et à tous pour cette nouvelle année. Merci de confirmer votre lecture.');
  await dlg.getByLabel('Demander une confirmation de lecture').check();
  await dlg.getByLabel('Communication officielle').check();
  await dlg.getByLabel('Épingler').check();
  await expect(dlg.getByRole('status')).toContainText(/étudiant/);          // aperçu du nombre de destinataires
  await dlg.getByRole('button', { name: 'Publier', exact: true }).click();
  await expect(staff.page.getByText(/Publié — les destinataires sont notifiés/)).toBeVisible();

  // 2) L'étudiant la voit en tête du mur, « À confirmer »
  const stu = await as(browser, ACCOUNTS.student);
  await stu.page.goto('/');
  const wall = stu.page.getByRole('region', { name: 'Annonces du campus' });
  const head = wall.locator('.wall-item.is-featured');
  await expect(head).toContainText(title);
  await expect(head).toContainText('À confirmer');
  await head.click();
  await expect(stu.page.getByRole('heading', { name: title })).toBeVisible();
  await expect(stu.page.getByText(/demande une confirmation de lecture/)).toBeVisible();
  await stu.page.getByRole('button', { name: 'J’ai lu' }).click();
  await expect(stu.page.getByText(/Vous avez confirmé votre lecture/)).toBeVisible();
  await stu.page.goto('/');
  await expect(wall.locator('.wall-item.is-featured')).not.toContainText('À confirmer');

  // 3) La communication voit le suivi nominatif et peut relancer
  await staff.page.goto('/campus');
  await staff.page.getByRole('link', { name: new RegExp(title) }).click();
  const reads = staff.page.getByRole('region', { name: 'Suivi des lectures' });
  await expect(reads).toContainText(/Lectures : 1 sur \d+ étudiant/);
  await reads.getByRole('button', { name: /Relancer/ }).click();
  await expect(staff.page.getByText(/Rappel envoyé à \d+ étudiant/)).toBeVisible();
  // L'étudiant n'a pas ce suivi
  await expect(stu.page.getByRole('region', { name: 'Suivi des lectures' })).toHaveCount(0);

  expect(errors.filter((e) => !/favicon/i.test(e))).toEqual([]);
  await staff.ctx.close(); await stu.ctx.close();
});

test('le mur défile tout seul, s’arrête avec Pause et laisse le contrôle à l’utilisateur', async ({ browser }) => {
  const staff = await as(browser, ACCOUNTS.communication);
  for (const n of ['A', 'B', 'C']) {
    const r = await staff.page.request.post('/api/campus/announcements', { data: { title: `Mur test ${n} ${Math.random().toString(36).slice(2, 6)}`, body: 'Texte de test pour le mur d’annonces.', category: 'annonce' }, headers: { origin: BASE } });
    expect(r.status()).toBe(201);
  }
  const stu = await as(browser, ACCOUNTS.student);
  await stu.page.goto('/');
  const wall = stu.page.getByRole('region', { name: 'Annonces du campus' });
  const slide = wall.locator('.wall-slide .wall-title');
  await expect(slide).toBeVisible();
  const first = await slide.innerText();
  await expect(slide).not.toHaveText(first, { timeout: 15_000 });           // elle a défilé
  await wall.getByRole('button', { name: 'Pause' }).click();
  const frozen = await slide.innerText();
  await stu.page.waitForTimeout(7500);
  await expect(slide).toHaveText(frozen);                                   // en pause : rien ne bouge
  await wall.getByRole('button', { name: 'Annonce suivante' }).click();
  await expect(slide).not.toHaveText(frozen);                               // la main reste à l'utilisateur
  await staff.ctx.close(); await stu.ctx.close();
});
