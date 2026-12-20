import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

/**
 * PWA : un devoir validé sans réseau est gardé sur l'appareil puis envoyé au retour de la connexion (avec l'heure de l'appareil) ;
 * des documents favoris sont téléchargés à l'avance et s'ouvrent sans réseau.
 */
test.use({ viewport: { width: 1280, height: 900 } });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

test('devoir validé hors connexion : gardé sur l’appareil, envoyé tout seul au retour du réseau', async ({ page, context }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/');
  const due = await page.evaluate(async () => (await (await fetch('/api/dashboard')).json()).dueAssignments as any[]);
  const target = due.find((a) => !a.status)!;
  expect(target, 'un devoir à rendre dans les données de démonstration').toBeTruthy();
  await page.goto(`/learn/devoirs/${target.id}`);
  await expect(page.getByRole('heading', { name: target.title })).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText('Vous êtes hors connexion : votre travail sera gardé')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'rapport-hors-ligne.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByRole('button', { name: 'Garder pour l’envoyer au retour du réseau' }).click();
  const pending = page.getByRole('status').filter({ hasText: 'En attente d’envoi' });
  await expect(pending).toBeVisible();
  await expect(pending).toContainText('rapport-hors-ligne.pdf');
  expect(db('SELECT 1 FROM submissions WHERE assignment_id = ?', target.id)).toHaveLength(0);   // rien n'est parti

  const before = Date.now();
  await context.setOffline(false);
  await expect(pending).toHaveCount(0, { timeout: 30_000 });
  const rows = db<any>('SELECT offline_at, is_late, file_id FROM submissions WHERE assignment_id = ?', target.id);
  expect(rows).toHaveLength(1);
  expect(rows[0].file_id).toBeTruthy();
  expect(Date.parse(rows[0].offline_at)).toBeLessThanOrEqual(before);   // l'heure de l'appareil est celle de la validation, pas celle de l'envoi
  expect(rows[0].is_late).toBe(0);
  expect(errors.filter((e) => !/favicon|Failed to fetch|net::ERR|offline/i.test(e))).toEqual([]);
});

async function teacherPublishFile(page: Page, courseId: number, title: string) {
  const up = await page.request.post('/api/files', { multipart: { scope: 'learn', file: { name: 'support.pdf', mimeType: 'application/pdf', buffer: PDF } }, headers: { origin: BASE } });
  expect(up.status()).toBe(201);
  const r = await page.request.post(`/api/learn/courses/${courseId}/resources`, { data: { title, kind: 'support', file_id: (await up.json()).id }, headers: { origin: BASE } });
  expect(r.status()).toBeLessThan(300);
  return (await r.json()).id as number;
}

test('documents favoris téléchargés à l’avance : disponibles et ouvrables sans réseau', async ({ page, context, browser }) => {
  const course = db<any>("SELECT c.id FROM courses c JOIN users u ON u.id = c.teacher_id WHERE u.email = ? AND c.status = 'published' LIMIT 1", ACCOUNTS.teacher)[0]?.id;
  expect(course, 'cours de l’enseignant de démonstration').toBeTruthy();
  const tp = await browser.newPage(); await apiLogin(tp, ACCOUNTS.teacher);
  const title = `Support hors ligne ${Date.now()}`;
  const resource = await teacherPublishFile(tp, course, title);
  await tp.close();

  await apiLogin(page, ACCOUNTS.student);
  const fav = await page.request.put(`/api/learn/resources/${resource}/favorite`, { data: { on: true }, headers: { origin: BASE } });
  expect(fav.status(), 'le support est visible par l’étudiant de démonstration').toBe(200);
  await page.goto('/hors-ligne');
  await page.getByRole('button', { name: 'Synchroniser maintenant' }).click();
  await expect(page.getByText(title)).toBeVisible();
  await page.getByRole('button', { name: 'Télécharger mes documents à l’avance' }).click();
  const row = page.locator('.list-row', { hasText: title });
  await expect(row.getByText('Disponible hors ligne')).toBeVisible();

  await context.setOffline(true);
  await page.reload().catch(() => {});   // la page est servie depuis la copie de l'application
  await expect(row.getByText('Disponible hors ligne')).toBeVisible({ timeout: 20_000 });
  const popup = page.waitForEvent('download', { timeout: 15_000 });
  await row.getByRole('button', { name: 'Ouvrir' }).click();
  const dl = await popup;
  expect(dl.suggestedFilename()).toMatch(/\.pdf$|support/i);
  await context.setOffline(false);
});
