import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, trackErrors, db } from './helpers';

test.use({ viewport: { width: 1280, height: 1000 } });

test('tableau de bord étudiant : anneau de la journée et série d’assiduité réelle', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/');
  const ring = page.getByRole('img', { name: /^Journée :/ });
  await expect(ring).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ma journée' })).toBeVisible();
  // Légende : les pauses sont en jaune comme sur le modèle d'emploi du temps
  await expect(page.locator('.day-ring .dot.is-break')).toHaveCSS('background-color', 'rgb(242, 194, 48)');
  expect(await page.locator('.day-ring circle.ring-arc.is-break').count()).toBeGreaterThan(0);

  // la série vient des séances pointées : la carte annonce le compte renvoyé par le serveur
  const me = await page.evaluate(async () => (await fetch('/api/attendance/me')).json());
  expect(typeof me.streak.current).toBe('number');
  const card = page.getByRole('region', { name: 'Assiduité' });
  await expect(card).toBeVisible();
  await expect(card.getByTestId('streak-count')).toContainText(String(me.streak.current));
  await expect(card).not.toContainText(/classement|rang/i);
  expect(errors.filter((e) => !/favicon/i.test(e))).toEqual([]);
  void db;
});
