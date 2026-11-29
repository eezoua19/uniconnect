import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, trackErrors } from './helpers';

// VRAI dans ces tests : le manifest et les icônes servis, l'enregistrement du service worker dans Chrome, son gestionnaire d'événement
// « push » (on lui remet un vrai PushEvent) et l'affichage de la notification. NON vérifié ici : la livraison réelle par les serveurs
// de Google/Mozilla/Apple (voir docs/PWA_PUSH.md pour l'essai manuel sur un vrai appareil).
test.use({ permissions: ['notifications'] });

test.describe('Application installable', () => {
  test('manifest valide, icônes servies, balises présentes', async ({ page, request }) => {
    await page.goto('/connexion');
    expect(await page.locator('link[rel="manifest"]').getAttribute('href')).toBe('/manifest.webmanifest');
    expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#14847A');
    const m = await (await request.get('/manifest.webmanifest')).json();
    expect(m.display).toBe('standalone'); expect(m.start_url).toMatch(/^\//); expect(m.name).toBe('UniConnect');
    const sizes = m.icons.map((i: any) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '512x512:maskable']));
    for (const i of [...m.icons, { src: '/icons/apple-touch-icon.png' }]) {
      const r = await request.get(i.src);
      expect(r.status(), i.src).toBe(200); expect(r.headers()['content-type'], i.src).toContain('image/png');
      if (i.sizes) { const b = await r.body(); expect(b.readUInt32BE(16), `${i.src} largeur`).toBe(Number(i.sizes.split('x')[0])); }   // en-tête PNG : largeur réelle
    }
  });
});

test.describe('Service worker : notification push', () => {
  test('un message push affiche une notification ; un lien externe est neutralisé', async ({ page, context }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 15_000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    const shown = await sw.evaluate(async () => {
      const fire = (payload: unknown) => new Promise<void>((resolve) => {
        const ev: any = new (self as any).PushEvent('push', { data: JSON.stringify(payload) });
        let p: Promise<unknown> = Promise.resolve(); const w = ev.waitUntil.bind(ev); ev.waitUntil = (x: Promise<unknown>) => { p = x; w(x); };
        self.dispatchEvent(ev); p.then(() => resolve(), () => resolve());
      });
      await fire({ title: 'Devoir à rendre', body: 'Mini-projet demain', link: '/learn/devoirs', tag: 'assignment' });
      await fire({ title: 'Lien piégé', link: 'https://evil.example/phish', tag: 'x' });
      await fire({ title: 'Lien piégé 2', link: '//evil.example/phish', tag: 'y' });
      const list = await (self as any).registration.getNotifications();
      return list.map((n: any) => ({ title: n.title, body: n.body, tag: n.tag, link: n.data?.link }));
    });
    const by = Object.fromEntries(shown.map((n: any) => [n.tag, n]));
    expect(by.assignment).toMatchObject({ title: 'Devoir à rendre', body: 'Mini-projet demain', link: '/learn/devoirs' });
    expect(by.x.link).toBe('/'); expect(by.y.link).toBe('/');
    expect(errors, errors.join(' | ')).toEqual([]);
  });
});

test.describe('Réglage dans le profil', () => {
  test('la carte « Notifications sur cet appareil » s’affiche et l’activation donne un résultat clair (succès ou refus expliqué)', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByRole('tab', { name: 'Notifications' }).click();
    await expect(page.getByRole('heading', { name: 'Notifications sur cet appareil' })).toBeVisible();
    await expect(page.getByText(/n’affichent que le titre/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Activer sur cet appareil/ })).toBeVisible();
    await page.getByRole('button', { name: /Activer sur cet appareil/ }).click();
    // Chrome sans accès au service de Google (réseau, headless) peut refuser l'abonnement : le message doit alors être explicite, jamais un écran cassé
    const ok = page.getByText('Notifications activées sur cet appareil');
    const ko = page.locator('.toast, [role="status"], [role="alert"]').filter({ hasText: /./ });
    await expect(ok.or(ko.first())).toBeVisible({ timeout: 20_000 });
    test.info().annotations.push({ type: 'abonnement réel Chrome', description: (await ok.isVisible()) ? 'réussi' : 'refusé ou indisponible dans cet environnement' });
  });
});
