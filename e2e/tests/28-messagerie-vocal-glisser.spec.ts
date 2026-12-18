import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ACCOUNTS, apiLogin, db, trackErrors } from './helpers';

// Notes vocales et réponse par glissement, du point de vue de Kévin (etudiant1). Le micro est un flux de test fourni par Chrome ;
// l'enregistrement, l'envoi, la lecture et le glissement sont ceux de l'application, sans simulation.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });

async function a11y(page: Page, label: string, zone: string) {
  await page.waitForTimeout(600);
  const r = await new AxeBuilder({ page }).include(zone).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ×${v.nodes.length} → ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' ; ')}`);
  expect(bad, `${label} : défauts d'accessibilité`).toEqual([]);
}

test('message vocal : enregistrer, envoyer, écouter, puis y répondre en le glissant', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/chat');
  await page.locator('.chat-item', { hasText: 'Fatou Bamba' }).click();

  // Annuler ne laisse rien derrière soi
  await page.getByRole('button', { name: 'Enregistrer un message vocal' }).click();
  await expect(page.getByRole('group', { name: 'Enregistrement d’un message vocal' })).toBeVisible();
  await page.getByRole('button', { name: 'Annuler l’enregistrement' }).click();
  await expect(page.getByRole('group', { name: 'Enregistrement d’un message vocal' })).toHaveCount(0);
  expect(db("SELECT id FROM files WHERE mime LIKE 'audio/%'")).toHaveLength(0);

  // Enregistrer environ 2 secondes puis envoyer
  await page.getByRole('button', { name: 'Enregistrer un message vocal' }).click();
  const timer = page.getByRole('timer');
  await expect(timer).toHaveText(/^0:0[2-9]$/, { timeout: 8000 });
  await a11y(page, 'enregistrement en cours', '.chat-recording');
  await page.getByRole('button', { name: 'Envoyer le message vocal' }).click();
  const voice = page.locator('.msg.mine .voice').last();
  await expect(voice).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.bubble.pending')).toHaveCount(0);
  const rows = db("SELECT f.mime, f.original_name, f.size, m.file_id FROM files f JOIN messages m ON m.file_id = f.id WHERE f.mime LIKE 'audio/%'");
  expect(rows).toHaveLength(1);
  expect(rows[0].original_name).toMatch(/^vocal-[2-9]s\.(webm|ogg|m4a)$/);
  expect(rows[0].size).toBeGreaterThan(500);

  // Lecture réelle : la position avance, la pause fonctionne
  await voice.getByRole('button', { name: 'Écouter le message vocal' }).click();
  await expect(voice.getByRole('button', { name: 'Mettre en pause le message vocal' })).toBeVisible();
  await expect.poll(() => voice.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime), { timeout: 8000 }).toBeGreaterThan(0.2);
  await voice.getByRole('button', { name: 'Mettre en pause le message vocal' }).click();
  await expect(voice.getByRole('button', { name: 'Écouter le message vocal' })).toBeVisible();
  await a11y(page, 'message vocal affiché', '.voice');

  // Glisser le message vers la droite : trop court = rien, assez long = la réponse s'ouvre
  const meta = page.locator('.msg.mine', { has: page.locator('.voice') }).last().locator('.voice-time');
  await meta.scrollIntoViewIfNeeded();
  const box = (await meta.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.chat-replying')).toHaveCount(0);
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 4 });
  await expect(page.locator('.msg.swipe-ready')).toHaveCount(0);
  await page.mouse.move(x + 90, y, { steps: 6 });
  await expect(page.locator('.msg.swipe-ready')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('.chat-replying')).toContainText('🎤 Message vocal');
  await expect(page.getByRole('textbox', { name: 'Votre message' })).toBeFocused();

  await page.getByRole('textbox', { name: 'Votre message' }).fill('Écoute mon vocal 😉');
  await page.keyboard.press('Enter');
  const sent = page.locator('.msg.mine', { hasText: 'Écoute mon vocal' });
  await expect(sent.locator('.bubble-quote')).toContainText('🎤 Message vocal');
  const reply = db("SELECT r.reply_to_id, o.file_id FROM messages r JOIN messages o ON o.id = r.reply_to_id WHERE r.body = 'Écoute mon vocal 😉'");
  expect(reply).toHaveLength(1);
  expect(reply[0].file_id).toBe(rows[0].file_id);
  expect(errors).toEqual([]);
});

test('glisser un message reçu vers la droite le cite ; un défilement vertical ne déclenche rien', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/chat');
  await page.locator('.chat-item', { hasText: 'Fatou Bamba' }).click();
  const target = page.locator('.msg:not(.mine)', { hasText: 'Merci beaucoup, tu me sauves' }).locator('.bubble-text');
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + 8, y = box.y + box.height / 2;
  // mouvement surtout vertical : pas de réponse
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 20, y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.chat-replying')).toHaveCount(0);
  // glissement horizontal franc : réponse
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 100, y + 4, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.chat-replying')).toContainText('Merci beaucoup');
  // la bulle revient à sa place et le tap suivant n'ouvre pas les actions par erreur
  await expect(page.locator('.msg.swipe-on')).toHaveCount(0);
  await expect(page.locator('.msg.selected')).toHaveCount(0);
  expect(errors).toEqual([]);
});
