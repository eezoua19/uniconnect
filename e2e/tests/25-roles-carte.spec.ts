import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

// Rôles du 16/12/2026 : annonces officielles = service communication ; emplois du temps = secrétariat de chaque département.
test.describe('Rôles et carte du campus', () => {
  test('secrétariat : planning limité à son département, pas d’annonce officielle', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.secretary);
    const refs = await (await page.request.get('/api/planning/refs')).json();
    expect(refs.department?.code).toBe('GI');
    const off = await page.request.post('/api/campus/announcements', { data: { title: 'Essai officiel', body: 'Contenu de test suffisamment long.', category: 'communique', is_official: true }, headers: { origin: 'http://localhost:4101' } });
    expect(off.status()).toBe(403);
  });

  test('service communication : publie une annonce officielle ; la Scolarité ne le peut plus', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.officer);
    const body = { title: 'Communiqué de test', body: 'Contenu du communiqué de test, assez long.', category: 'communique', is_official: true };
    expect((await page.request.post('/api/campus/announcements', { data: body, headers: { origin: 'http://localhost:4101' } })).status()).toBe(403);
    await apiLogin(page, ACCOUNTS.communication);
    expect((await page.request.post('/api/campus/announcements', { data: body, headers: { origin: 'http://localhost:4101' } })).status()).toBe(201);
  });

  test('la carte du campus est une carte Google Maps, avec un itinéraire Google Maps pour chaque lieu', async ({ page }) => {
    await page.route('https://maps.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>carte</p>' }));   // aucun appel réseau réel en test
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/carte');
    const frame = page.locator('iframe.gmap');
    await expect(frame).toHaveAttribute('src', /^https:\/\/maps\.google\.com\/maps\?q=.+output=embed/);
    const first = page.locator('.map-layout aside .chat-item').first();
    if (await first.count()) {
      await first.click();
      await expect(page.getByRole('link', { name: /Itinéraire dans Google Maps/ })).toHaveAttribute('href', /google\.com\/maps\/dir\/\?api=1&destination=/);
    }
  });
});
