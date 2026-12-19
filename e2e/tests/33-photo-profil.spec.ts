import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

// Cliquer sur la photo de quelqu'un ouvre sa fiche ; la photo s'agrandit ; un profil privé ne montre que ce qu'on voyait déjà.
const OTHER = 'etudiant2@demo.uniconnect.ci';
const user = (email: string) => db<{ id: number; first_name: string; last_name: string }>('SELECT id, first_name, last_name FROM users WHERE email = ?', email)[0];
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const headers = { origin: BASE };

/** L'autre étudiant met une vraie photo, par les mêmes routes que la page Profil. */
async function setPhoto(page: Page, visibility: 'campus' | 'private') {
  await apiLogin(page, OTHER);
  await page.goto('/');
  const buffer = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 600; c.height = 800; const x = c.getContext('2d')!; x.fillStyle = '#2E9E6E'; x.fillRect(0, 0, 600, 800); x.fillStyle = '#fff'; x.beginPath(); x.arc(300, 320, 140, 0, 7); x.fill(); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  const up = await page.request.post('/api/files', { multipart: { scope: 'avatar', file: { name: 'moi.png', mimeType: 'image/png', buffer } }, headers });
  expect(up.ok()).toBe(true);
  expect((await page.request.patch('/api/auth/profile', { data: { avatar_file_id: (await up.json()).id }, headers })).ok()).toBe(true);
  expect((await page.request.patch('/api/social/me', { data: { profile_visibility: visibility, headline: 'Curieux de tout' }, headers })).ok()).toBe(true);
}

test('photo cliquable dans la messagerie : fiche, photo en grand, profil complet ; et profil privé respecté', async ({ browser }) => {
  const ctx = { baseURL: BASE };
  const b = await (await browser.newContext(ctx)).newPage();
  await setPhoto(b, 'campus');
  const a = await (await browser.newContext({ ...ctx, viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })).newPage();
  const errors = trackErrors(a);
  await a.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  await apiLogin(a, ACCOUNTS.student);
  const o = user(OTHER), name = `${o.first_name} ${o.last_name}`;
  const conv = (await (await a.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: o.id }, headers })).json()).id;
  await a.request.post(`/api/chat/conversations/${conv}/messages`, { data: { body: 'coucou', client_id: `photo-profil-${conv}` }, headers });

  // depuis la liste, sur téléphone
  await a.goto('/chat');
  await a.getByRole('button', { name: `Voir la photo et le profil de ${name}` }).click();
  const card = a.getByRole('dialog', { name });
  await expect(card).toContainText('Curieux de tout');
  await expect.poll(() => card.getByRole('img', { name }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(600);
  expect(new URL(a.url()).pathname).toBe('/chat');   // la conversation ne s'ouvre pas en même temps
  await a.waitForTimeout(400); await shot(a, 'fiche-tel');
  await card.getByRole('button', { name: 'Agrandir la photo' }).click();
  await expect(a.locator('.person-photo-full')).toBeInViewport({ ratio: 1 }); await a.waitForTimeout(400); await shot(a, 'photo-tel');
  await a.keyboard.press('Escape');   // ferme la photo, pas la fiche
  await expect(a.locator('.person-photo-full')).toHaveCount(0); await expect(card).toBeVisible();
  await card.getByRole('link', { name: 'Profil complet' }).click();
  await expect(a).toHaveURL(new RegExp(`/communaute/profil/${o.id}$`)); await expect(card).toHaveCount(0);
  await a.getByRole('button', { name: `Agrandir la photo de ${name}` }).click(); await expect(a.locator('.person-photo-full')).toBeVisible();
  await a.keyboard.press('Escape');

  // profil privé : rien de plus que la photo et le nom
  expect((await b.request.patch('/api/social/me', { data: { profile_visibility: 'private' }, headers })).ok()).toBe(true);
  await a.setViewportSize({ width: 1280, height: 800 }); await a.goto(`/chat/${conv}`);
  await a.locator('.chat-head').getByRole('button', { name: /^Voir la photo/ }).click();
  await expect(card).toContainText('n’est pas visible pour vous');
  await expect(card).not.toContainText('Curieux de tout'); await expect(card.getByRole('link', { name: 'Profil complet' })).toHaveCount(0);
  await a.waitForTimeout(400); await shot(a, 'fiche-privee');
  expect((await b.request.patch('/api/social/me', { data: { profile_visibility: 'campus' }, headers })).ok()).toBe(true);
  expect(errors.filter((e) => !/404/.test(e))).toEqual([]);   // la réponse « profil non visible » est attendue
});
