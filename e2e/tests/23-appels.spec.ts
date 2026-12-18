import { test, expect, type Browser, type Page } from '@playwright/test';
import { ACCOUNTS, apiLogin, db } from './helpers';

// Appels voix / vidéo réels : deux navigateurs connectés (deux étudiants), micro et caméra simulés par Chrome (flux de test),
// connexion WebRTC de poste à poste réellement établie. Aucune simulation côté application.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone', 'camera'] });

const ME = ACCOUNTS.student, PEER = 'etudiant2@demo.uniconnect.ci';

async function setup(browser: Browser) {
  const mk = async (email: string) => {
    const ctx = await browser.newContext({ baseURL: 'http://localhost:4101', permissions: ['microphone', 'camera'], viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
    await apiLogin(page, email);
    return { ctx, page };
  };
  const a = await mk(ME), b = await mk(PEER);
  const peerId = db<{ id: number }>('SELECT id FROM users WHERE email = ?', PEER)[0].id;
  const r = await a.page.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: peerId }, headers: { origin: 'http://localhost:4101' } });
  const conv = (await r.json()).id as number;
  for (const p of [a.page, b.page]) await p.goto(`/chat/${conv}`);
  // le temps réel se connecte un peu après l'affichage : on attend qu'il le soit des deux côtés
  for (const p of [a.page, b.page]) await expect(p.getByRole('button', { name: /Appel vocal avec/ })).toBeVisible();
  await a.page.waitForTimeout(2500);
  return { a, b, conv };
}
const clock = (p: Page) => p.locator('.call-status').filter({ hasText: /^\d\d:\d\d$/ });

test.describe('Appels voix et vidéo dans la messagerie', () => {
  test('appel vocal : sonnerie chez l’autre, réponse, durée affichée des deux côtés, raccrocher laisse une trace', async ({ browser }) => {
    const { a, b } = await setup(browser);
    await a.page.getByRole('button', { name: /Appel vocal avec/ }).click();
    await expect(a.page.locator('.call-panel')).toContainText('Appel en cours');
    const incoming = b.page.getByRole('alertdialog');
    await expect(incoming).toContainText('Appel vocal entrant');
    await incoming.getByRole('button', { name: /Répondre à/ }).click();
    await expect(clock(a.page)).toBeVisible({ timeout: 20_000 });
    await expect(clock(b.page)).toBeVisible({ timeout: 20_000 });
    // le flux sonore distant arrive bien (une piste audio active)
    // le son est réellement joué (pas seulement une piste présente) : l'élément audio avance
    await expect.poll(() => b.page.getByTestId('call-audio').evaluate((v: HTMLAudioElement) => (v.paused ? -1 : v.currentTime)), { timeout: 15_000 }).toBeGreaterThan(0.5);
    await b.page.getByRole('button', { name: 'Couper le micro' }).click();
    await expect(b.page.getByRole('button', { name: 'Réactiver le micro' })).toHaveAttribute('aria-pressed', 'true');
    await a.page.getByRole('button', { name: 'Raccrocher' }).click();
    await expect(a.page.locator('.call-panel')).toHaveCount(0);
    await expect(b.page.locator('.call-panel')).toHaveCount(0);
    await expect(a.page.locator('.chat-messages').getByText(/Appel vocal · \d+ s/)).toBeVisible();
    await expect(b.page.locator('.chat-messages').getByText(/Appel vocal · \d+ s/)).toBeVisible();
    await a.ctx.close(); await b.ctx.close();
  });

  test('appel vidéo : l’image distante arrive réellement (largeur > 0) des deux côtés', async ({ browser }) => {
    const { a, b } = await setup(browser);
    await a.page.getByRole('button', { name: /Appel vidéo avec/ }).click();
    await b.page.getByRole('alertdialog').getByRole('button', { name: /Répondre à/ }).click();
    await expect(clock(a.page)).toBeVisible({ timeout: 20_000 });
    await expect(clock(b.page)).toBeVisible({ timeout: 20_000 });
    for (const p of [a.page, b.page]) {
      await expect.poll(() => p.evaluate(() => (document.querySelector('.call-remote') as HTMLVideoElement | null)?.videoWidth ?? 0), { timeout: 15_000 }).toBeGreaterThan(0);
    }
    await b.page.getByRole('button', { name: 'Couper la caméra' }).click();
    await expect(b.page.getByRole('button', { name: 'Réactiver la caméra' })).toBeVisible();
    await b.page.getByRole('button', { name: 'Raccrocher' }).click();
    await expect(a.page.locator('.call-panel')).toHaveCount(0);
    await expect(a.page.locator('.chat-messages').getByText(/Appel vidéo · \d+ s/)).toBeVisible();
    await a.ctx.close(); await b.ctx.close();
  });

  test('refus : l’appelant est prévenu et la conversation garde la trace', async ({ browser }) => {
    const { a, b } = await setup(browser);
    await a.page.getByRole('button', { name: /Appel vocal avec/ }).click();
    await b.page.getByRole('alertdialog').getByRole('button', { name: /Refuser l’appel/ }).click();
    await expect(a.page.getByRole('status').filter({ hasText: 'Appel refusé' })).toBeVisible();
    await expect(a.page.locator('.call-panel')).toHaveCount(0);
    await expect(b.page.locator('.chat-messages').getByText('Appel vocal refusé')).toBeVisible();
    await a.ctx.close(); await b.ctx.close();
  });

  test('accessibilité : la sonnerie est une boîte d’alerte nommée, les boutons ont un libellé', async ({ browser }) => {
    const { a, b } = await setup(browser);
    await a.page.getByRole('button', { name: /Appel vocal avec/ }).click();
    const incoming = b.page.getByRole('alertdialog');
    await expect(incoming).toBeVisible();
    await expect(incoming.getByRole('button', { name: /Refuser/ })).toBeVisible();
    await expect(incoming.getByRole('button', { name: /Répondre/ })).toBeVisible();
    await a.page.getByRole('button', { name: 'Raccrocher' }).click();
    await a.ctx.close(); await b.ctx.close();
  });
});
