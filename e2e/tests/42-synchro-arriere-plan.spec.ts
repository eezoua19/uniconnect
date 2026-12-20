import { test, expect } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db } from './helpers';

/**
 * Renvoi en arrière-plan : le travail gardé hors connexion est envoyé par le service worker (événement « sync » du navigateur),
 * sans que la page n'intervienne. On neutralise l'écoute « online » de la page pour prouver que c'est bien le service worker qui envoie.
 */
test.use({ viewport: { width: 1280, height: 900 } });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

test('devoir gardé hors connexion : envoyé par le service worker, une seule fois', async ({ page, context, browser }) => {
  // un devoir neuf, publié par l'enseignant de démonstration
  const course = db<any>("SELECT c.id FROM courses c JOIN users u ON u.id = c.teacher_id WHERE u.email = ? AND c.status = 'published' LIMIT 1", ACCOUNTS.teacher)[0]?.id;
  expect(course).toBeTruthy();
  const tp = await browser.newPage(); await apiLogin(tp, ACCOUNTS.teacher);
  const title = `Devoir synchro ${Date.now()}`;
  const made = await tp.request.post(`/api/learn/courses/${course}/assignments`, { data: { title, due_at: new Date(Date.now() + 3 * 86400_000).toISOString(), max_points: 10 }, headers: { origin: BASE } });
  expect(made.status()).toBeLessThan(300);
  const assignment = (await made.json()).id as number;
  await tp.close();

  await apiLogin(page, ACCOUNTS.student);
  await page.goto(`/learn/devoirs/${assignment}`);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  // le service worker doit contrôler la page (installé au premier chargement)
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 15_000 });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  await context.setOffline(true);
  await page.locator('input[type=file]').setInputFiles({ name: 'synchro.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByRole('button', { name: 'Garder pour l’envoyer au retour du réseau' }).click();
  const pending = page.getByRole('status').filter({ hasText: 'En attente d’envoi' });
  await expect(pending).toBeVisible();
  expect(db('SELECT 1 FROM submissions WHERE assignment_id = ?', assignment)).toHaveLength(0);

  // la page n'enverra rien elle-même : seul le service worker peut le faire
  await page.evaluate(() => window.addEventListener('online', (e) => e.stopImmediatePropagation(), true));
  await context.setOffline(false);

  const cdp = await context.newCDPSession(page);
  let registrationId = '';
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e: any) => { const r = e.registrations?.find((x: any) => x.scopeURL.startsWith(BASE)); if (r) registrationId = r.registrationId; });
  await cdp.send('ServiceWorker.enable');
  await expect.poll(() => registrationId, { timeout: 10_000 }).not.toBe('');
  await cdp.send('ServiceWorker.dispatchSyncEvent', { origin: BASE, registrationId, tag: 'uc-flush-submissions', lastChance: false });

  await expect.poll(() => db('SELECT 1 FROM submissions WHERE assignment_id = ?', assignment).length, { timeout: 30_000 }).toBe(1);
  await expect(pending).toHaveCount(0, { timeout: 15_000 });   // la page est prévenue par le service worker
  await page.waitForTimeout(1500);
  expect(db('SELECT 1 FROM submissions WHERE assignment_id = ?', assignment)).toHaveLength(1);   // jamais deux fois
  expect(db<any>('SELECT offline_at FROM submissions WHERE assignment_id = ?', assignment)[0].offline_at).toBeTruthy();
});
