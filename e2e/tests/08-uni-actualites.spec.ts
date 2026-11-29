import { test, expect } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db } from './helpers';

// Uni réagit aux VRAIES données de l'étudiant : un devoir à rendre dans quelques heures l'inquiète, le dépôt le fait sauter de joie.
test.describe.serial('Uni réagit aux devoirs', () => {
  const title = 'E2E devoir urgent';
  let assignmentId = 0;

  test('un devoir à rendre dans 5 heures : Uni s’inquiète, le dit, et l’annonce aux lecteurs d’écran', async ({ page, browser }) => {
    // L'enseignant publie un devoir pour un cours que l'étudiant voit
    const teacherId = db<any>('SELECT id FROM users WHERE email = ?', ACCOUNTS.teacher)[0].id;
    const course = db<any>("SELECT c.id FROM courses c WHERE c.teacher_id = ? AND c.status = 'published' ORDER BY c.id", teacherId)[0];
    const ctx = await browser.newContext(); const tp = await ctx.newPage();
    await apiLogin(tp, ACCOUNTS.teacher);
    const r = await tp.request.post(`/api/learn/courses/${course.id}/assignments`, { data: { title, due_at: new Date(Date.now() + 5 * 3600_000).toISOString(), max_points: 20, allow_late: false }, headers: { origin: BASE } });
    expect(r.status(), await r.text()).toBe(201);
    assignmentId = (await r.json()).id;
    await ctx.close();

    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const uni = page.locator('.mascot');
    await expect(uni).toHaveAttribute('data-feel', 'worried', { timeout: 15_000 });
    await expect(uni).toHaveAccessibleName(new RegExp(`Rappel : Il te reste « ${title} »`));
    await expect(page.locator('.mc-bubble')).toContainText(title, { timeout: 15_000 }); // la bulle annonce le vrai devoir
    await expect(uni.locator('.mc-brow')).toHaveCount(2);                                 // sourcils inquiets
    await expect(uni.locator('.mc-sweat')).toHaveCount(1);                                // goutte de sueur
  });

  test('l’étudiant dépose son travail : Uni saute de joie et félicite, puis ne s’inquiète plus de ce devoir', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto(`/learn/devoirs/${assignmentId}`);
    await page.locator('input[type=file]').setInputFiles({ name: 'rendu.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') });
    await page.getByRole('button', { name: 'Déposer mon travail' }).click();
    const uni = page.locator('.mascot');
    await expect(uni).toHaveAttribute('data-feel', 'happy', { timeout: 10_000 });
    await expect(page.locator('.mc-bubble')).toContainText('Bravo');
    await expect(uni.locator('.mc-spark').first()).toBeVisible();
    // quelques secondes plus tard : retour au calme, et plus aucun rappel pour ce devoir
    await expect(uni).toHaveAttribute('data-feel', 'normal', { timeout: 12_000 });
    await expect(uni).not.toHaveAccessibleName(new RegExp(title));
  });

  test('sans échéance proche, Uni reste serein (pas de rappel inventé)', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.teacher); // un enseignant n'a aucun devoir « à rendre »
    await page.goto('/');
    await expect(page.locator('.mascot')).toHaveAttribute('data-feel', 'normal');
    await expect(page.locator('.mascot')).not.toHaveAccessibleName(/Rappel/);
  });
});
