import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, apiLogin, trackErrors } from './helpers';

// Confort de l'assistant. Le serveur d'essai n'a pas d'IA : les capacités annoncées par /status sont donc simulées ici pour tester
// l'INTERFACE (le serveur, lui, est testé à part avec un faux Gemini, et le flux réel avec la vraie clé par npm run assist:check).
const status = (page: Page, over: Record<string, unknown> = {}) =>
  page.route('**/api/assist/status', (r) => r.fulfill({ json: { mode: 'ai', provider: 'gemini', voice: false, attach: false, attachPdf: false, stream: false, quota: { used: 5, limit: 40 }, ...over } }));

test('suggestions tirées de la vie réelle de l’étudiant, et utilisables', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/assistant');
  await expect(page.getByText('Questions suggérées pour vous')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Quels devoirs dois-je rendre cette semaine/ })).toBeVisible();        // devoirs réellement non rendus
  const next = page.getByRole('button', { name: /^Où est mon prochain cours \(.+\) \?/ });                               // nom de la matière du prochain cours
  await expect(next).toBeVisible();
  await page.getByRole('button', { name: /^Quels devoirs dois-je rendre cette semaine/ }).click();
  await expect(page.locator('main')).toContainText('Mini-projet', { timeout: 15_000 });                                  // réponse issue des vraies données
  expect(errors, errors.join(' | ')).toEqual([]);
});

test('compteur de réponses IA restantes : normal, bientôt épuisé, épuisé', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await status(page, { quota: { used: 5, limit: 40 } });
  await page.goto('/assistant');
  await expect(page.getByTestId('quota')).toContainText('35 questions IA restantes');
  await page.unroute('**/api/assist/status'); await status(page, { quota: { used: 38, limit: 40 } });
  await page.reload();
  await expect(page.getByTestId('quota')).toContainText('2 questions IA restantes');
  await page.unroute('**/api/assist/status'); await status(page, { quota: { used: 40, limit: 40 } });
  await page.reload();
  await expect(page.getByTestId('quota')).toContainText('Limite atteinte');
  await page.unroute('**/api/assist/status'); await status(page, { mode: 'fallback' });
  await page.reload();
  await expect(page.getByTestId('quota')).toHaveCount(0);                                                               // sans IA : pas de compteur trompeur
  await expect(page.getByText('aucune IA externe n’est configurée')).toBeVisible();
});

test('texte en continu : il s’écrit morceau par morceau, puis le message final (avec ses boutons) le remplace', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await status(page, { stream: true });
  // vrai ReadableStream côté navigateur, morceaux espacés de 700 ms (le décodage et l'affichage progressif du client sont réellement testés)
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    (window as any).__bodies = [];
    window.fetch = (input: any, init?: any) => {
      if (String(input).includes('/api/assist/ask/stream')) {
        (window as any).__bodies.push(JSON.parse(init.body));
        const enc = new TextEncoder();
        const ev = (e: string, d: unknown) => enc.encode(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
        const stream = new ReadableStream({
          async start(c) {
            c.enqueue(ev('meta', { conversation_id: 4242 }));
            for (const t of ['Voici ', 'la réponse ', 'en direct.']) { await new Promise((r) => setTimeout(r, 700)); c.enqueue(ev('delta', { t })); }
            await new Promise((r) => setTimeout(r, 300));
            c.enqueue(ev('done', { conversation_id: 4242, message: { id: 9001, role: 'assistant', content: 'Voici la réponse en direct.', mode: 'ai', sources: [], actions: [] } }));
            c.close();
          },
        });
        return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
      }
      return real(input, init);
    };
  });
  await page.goto('/assistant');
  await page.getByLabel('Votre question').fill('Dis-moi quelque chose');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  // en cours : début du texte visible, curseur présent, PAS encore de boutons d'actions
  await expect(page.getByText(/^Voici $|^Voici la réponse $/).or(page.locator('.uni-caret')).first()).toBeVisible({ timeout: 4000 });
  await expect(page.locator('.uni-caret')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Actions sur cette réponse' })).toHaveCount(0);
  const partial = await page.locator('main').innerText();
  expect(partial).not.toContain('en direct.');                                                                          // le texte n'est pas encore complet
  // fin : message final, curseur disparu, boutons présents
  await expect(page.getByText('Voici la réponse en direct.', { exact: true })).toBeVisible({ timeout: 8000 });
  await expect(page.locator('.uni-caret')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Actions sur cette réponse' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__bodies[0])).toMatchObject({ question: 'Dis-moi quelque chose', lang: 'fr' });
});

test('langue des réponses : choix conservé et transmis au serveur', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await status(page, { stream: false });
  let sent: any = null;
  await page.route('**/api/assist/ask', async (r) => { sent = r.request().postDataJSON(); await r.fulfill({ json: { conversation_id: 7, message: { id: 1, role: 'assistant', content: 'Your next exam is on Friday.', mode: 'ai', sources: [], actions: [] } } }); });
  await page.goto('/assistant');
  await page.getByRole('button', { name: /Options/ }).click();
  await page.getByLabel('Langue des réponses').selectOption('en');
  await page.getByLabel('Votre question').fill('When is my next exam?');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('Your next exam is on Friday.')).toBeVisible();
  expect(sent).toMatchObject({ question: 'When is my next exam?', lang: 'en' });
  await page.reload();
  await page.getByRole('button', { name: /Options/ }).click();
  await expect(page.getByLabel('Langue des réponses')).toHaveValue('en');                                               // conservé
});

test('document joint : bouton, pastille, idées de questions, retrait', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await status(page, { attach: true, attachPdf: true });
  let attached = false, removed = false;
  await page.route('**/api/assist/attach', async (r) => { attached = /name="file"; filename="reseaux\.txt"/.test(r.request().postData() ?? ''); await r.fulfill({ status: 201, json: { conversation_id: 99, name: 'reseaux.txt', chars: 1234, truncated: false } }); });
  await page.route('**/api/assist/conversations/99/document', async (r) => { removed = r.request().method() === 'DELETE'; await r.fulfill({ json: { ok: true } }); });
  await page.goto('/assistant');
  await expect(page.getByRole('button', { name: /Joindre un document/ })).toBeVisible();
  await page.getByLabel('Document à joindre').setInputFiles({ name: 'reseaux.txt', mimeType: 'text/plain', buffer: Buffer.from('Cours de réseaux : le protocole TCP établit une connexion en trois étapes.') });
  await expect(page.getByText(/Document :/)).toContainText('reseaux.txt');
  await expect(page.getByText(/Document :/)).toContainText(/1\s?234 caractères/);
  await expect(page.getByText('J’ai lu « reseaux.txt »')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Résume ce document' })).toBeVisible();
  expect(attached).toBe(true);
  await page.getByRole('button', { name: 'Retirer le document de la conversation' }).click();
  await expect(page.getByText(/Document :/)).toHaveCount(0);
  expect(removed).toBe(true);
});

test('sans IA configurée : pas de bouton « joindre », la recherche documentaire reste disponible', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/assistant');
  await expect(page.getByRole('button', { name: /Joindre un document/ })).toHaveCount(0);
  await expect(page.getByLabel('Votre question')).toBeVisible();
});

test('« Où je peux dans les paramètres ? » : guide précis et bouton vers le Profil', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/assistant');
  await page.getByLabel('Votre question').fill('Où je peux dans les paramètres ?');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.locator('main')).toContainText('Notifications', { timeout: 15_000 });
  await page.getByRole('button', { name: /Emmène-moi : Profil et sécurité/ }).click();
  await expect(page).toHaveURL(/\/profil$/);
});
