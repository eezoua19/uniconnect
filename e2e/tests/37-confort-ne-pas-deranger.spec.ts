import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, apiLogin, trackErrors } from './helpers';

/**
 * « Ne pas déranger » choisi par l'étudiant (manuel et/ou pendant les cours, tous deux désactivés par défaut),
 * confort de lecture (police, espacement, interligne) et lecture à voix haute.
 */
test.use({ viewport: { width: 1280, height: 900 } });

// La synthèse vocale est remplacée par un enregistreur : on vérifie CE QUI serait lu, sans bruit ni dépendance aux voix de la machine.
async function spy(page: Page) {
  await page.addInitScript(() => {
    const spoken: any[] = []; (window as any).__spoken = spoken;
    const ss = window.speechSynthesis;
    ss.speak = (u: SpeechSynthesisUtterance) => { spoken.push({ text: u.text, lang: u.lang, rate: u.rate }); setTimeout(() => (u as any).onend?.(new Event('end')), 30_000); };
    ss.cancel = () => {};
  });
}

test('ne pas déranger : rien d’activé d’office, deux options indépendantes que l’étudiant règle et défait', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/profil');
  await page.getByRole('tab', { name: 'Notifications' }).click();
  const card = page.locator('#ne-pas-deranger');
  const manual = card.getByLabel('Ne pas déranger maintenant');
  const inClass = card.getByLabel('Activer automatiquement pendant mes cours');
  await expect(manual).not.toBeChecked(); await expect(inClass).not.toBeChecked();
  await expect(card.getByRole('status')).toContainText('Inactif');
  const top = page.getByRole('button', { name: /Ne pas déranger/ }).first();
  await expect(top).toHaveAttribute('aria-pressed', 'false');

  await manual.click(); await expect(manual).toBeChecked();
  await expect(card.getByRole('status')).toContainText('Actif en ce moment : vous l’avez activé');
  await expect(top).toHaveAttribute('aria-pressed', 'true');
  await page.reload();                                           // conservé côté serveur
  await page.getByRole('tab', { name: 'Notifications' }).click();
  await expect(page.locator('#ne-pas-deranger').getByLabel('Ne pas déranger maintenant')).toBeChecked();
  await page.locator('#ne-pas-deranger').getByLabel('Ne pas déranger maintenant').click();
  await expect(page.locator('#ne-pas-deranger').getByRole('status')).toContainText('Inactif');

  // option « pendant mes cours » : sa marge n'apparaît que si on la coche, et se désactive
  await inClass.click(); await expect(inClass).toBeChecked();
  await expect(card.getByLabel('Marge avant et après chaque cours')).toBeVisible();
  await card.getByLabel('Marge avant et après chaque cours').selectOption('10');
  await inClass.click(); await expect(inClass).not.toBeChecked();
  await expect(card.getByLabel('Marge avant et après chaque cours')).toHaveCount(0);

  // interrupteur rapide de la barre du haut
  await page.getByRole('button', { name: 'Activer « Ne pas déranger »' }).click();
  await expect(page.getByRole('button', { name: /Ne pas déranger : activé/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Ne pas déranger : activé/ }).click();
  await expect(page.getByRole('button', { name: 'Activer « Ne pas déranger »' })).toHaveAttribute('aria-pressed', 'false');
  expect(errors.filter((e) => !/favicon/i.test(e))).toEqual([]);
});

test('confort de lecture : police, espacement et interligne s’appliquent tout de suite et restent', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/profil');
  await page.getByLabel('Police').selectOption('readable');
  await page.getByLabel('Espacement des lettres et des mots').selectOption('wide');
  await page.getByLabel('Interligne').selectOption('relaxed');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-font', 'readable');
  await expect(html).toHaveAttribute('data-spacing', 'wide');
  await expect(html).toHaveAttribute('data-leading', 'relaxed');
  await expect(page.locator('body')).toHaveCSS('letter-spacing', /px$/);
  expect(await page.locator('body').evaluate((b) => getComputedStyle(b).fontFamily)).toMatch(/Verdana/);
  await page.reload();
  await expect(html).toHaveAttribute('data-font', 'readable');
  await page.getByLabel('Police').selectOption('default');
  await page.getByLabel('Espacement des lettres et des mots').selectOption('normal');
  await page.getByLabel('Interligne').selectOption('normal');
  await expect(html).not.toHaveAttribute('data-font', 'readable');
});

test('lecture à voix haute : « Lire ma journée » et l’écoute d’une publication, à la vitesse choisie', async ({ page }) => {
  await spy(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/profil');
  await page.getByLabel('Vitesse de la lecture à voix haute').selectOption('slow');
  await page.goto('/');
  await page.getByRole('button', { name: 'Lire ma journée' }).click();
  await expect(page.getByRole('button', { name: 'Arrêter la lecture' })).toBeVisible();
  const day = await page.evaluate(() => (window as any).__spoken);
  expect(day.length).toBeGreaterThan(0);
  expect(day[0].lang).toBe('fr-FR'); expect(day[0].rate).toBeCloseTo(0.8);
  expect(day.map((d: any) => d.text).join(' ')).toMatch(/Aujourd’hui|aucun cours/);

  await page.goto('/campus');
  await page.locator('a.card').first().click();
  await page.getByRole('button', { name: 'Écouter cette publication' }).click();
  const spoken = (await page.evaluate(() => (window as any).__spoken)).map((d: any) => d.text).join(' ');
  expect(spoken.length).toBeGreaterThan(20);
  await page.getByRole('button', { name: 'Arrêter la lecture' }).click();
  await expect(page.getByRole('button', { name: 'Écouter cette publication' })).toBeVisible();
  await page.goto('/profil'); await page.getByLabel('Vitesse de la lecture à voix haute').selectOption('normal');
});
