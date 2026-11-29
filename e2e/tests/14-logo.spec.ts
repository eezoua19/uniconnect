import { test, expect, type Page } from '@playwright/test';
import zlib from 'node:zlib';
import { ACCOUNTS, PASSWORD, apiLogin } from './helpers';

// Le Super Administrateur change le logo par l'interface ; on vérifie qu'il change PARTOUT, vu par un autre compte et hors connexion.
/** PNG rouge 600×400 (non carré : le navigateur doit le recadrer sans déformation). */
function redPng(w = 600, h = 400) {
  const row = Buffer.alloc(1 + w * 4); for (let x = 0; x < w; x++) row.set([220, 30, 30, 255], 1 + x * 4);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(t), d])) >>> 0); return Buffer.concat([l, Buffer.from(t), d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** Couleur du pixel central d'une image servie par le site (lue dans un canvas : prouve que c'est bien l'image rouge, pas seulement une adresse). */
const centerPixel = (page: Page, src: string) => page.evaluate(async (s) => {
  const img = new Image(); img.src = s; await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
  return { w: img.naturalWidth, rgba: Array.from(g.getImageData(img.naturalWidth >> 1, img.naturalHeight >> 1, 1, 1).data) };
}, src);

test('le Super Administrateur change le logo : il change partout, pour tout le monde, puis on revient à l’original', async ({ page, browser }) => {
  await apiLogin(page, ACCOUNTS.superadmin);
  try {
    await page.goto('/super');
    await page.getByRole('tab', { name: 'Identité visuelle' }).click();
    await expect(page.getByText('logo d’origine', { exact: true })).toBeVisible();
    await page.getByLabel('Fichier du nouveau logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: redPng() });
    await expect(page.getByRole('img', { name: 'Aperçu de l’icône d’installation' })).toBeVisible();
    await page.getByRole('button', { name: 'Appliquer ce logo partout' }).click();
    const pw = page.getByLabel('Mot de passe');
    if (await pw.waitFor({ timeout: 4000 }).then(() => true, () => false)) { await pw.fill(PASSWORD); await page.getByRole('button', { name: 'Confirmer' }).click(); }
    // le résultat visible compte plus que la bulle de confirmation (qui disparaît seule)
    await expect(page.getByAltText('Logo actuel')).toBeVisible({ timeout: 15_000 });

    // 1) pour le Super Administrateur lui-même : barre latérale et onglet du navigateur
    await expect(page.locator('.sidebar img.brand-img')).toHaveAttribute('src', /\/icons\/icon-192\.png\?v=[0-9a-f]{12}/);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /icon-192\.png\?v=/);

    // 2) pour un AUTRE compte (étudiant) dans un autre navigateur : sidebar, favicon, carte étudiante
    const other = await browser.newContext({ baseURL: 'http://localhost:4101' });
    const sp = await other.newPage();
    await apiLogin(sp, ACCOUNTS.student);
    await sp.goto('/');
    const side = sp.locator('.sidebar img.brand-img');
    await expect(side).toBeVisible();
    const src = (await side.getAttribute('src'))!;
    const px = await centerPixel(sp, src);
    expect(px.w).toBe(192); expect(px.rgba[0]).toBeGreaterThan(180); expect(px.rgba[1]).toBeLessThan(80);   // le rouge du logo envoyé
    await expect(sp.locator('link[rel="icon"]')).toHaveAttribute('href', /icon-192\.png\?v=/);
    await sp.goto('/carte-etudiant');
    await expect(sp.locator('img.brand-img').first()).toBeVisible();

    // 3) sans connexion : écran de connexion, manifest (icône d'installation) et notifications
    const anon = await browser.newContext({ baseURL: 'http://localhost:4101' });
    const ap = await anon.newPage();
    await ap.goto('/connexion');
    await expect(ap.locator('img.brand-img').first()).toBeVisible();
    const manifest = await (await ap.request.get('/manifest.webmanifest')).json();
    for (const icon of manifest.icons) {
      const m = await centerPixel(ap, icon.src);
      expect(m.w, icon.src).toBe(Number(icon.sizes.split('x')[0]));
      expect(m.rgba[0] > 150 && m.rgba[2] < 100 || icon.purpose === 'maskable', `${icon.src} : le logo envoyé`).toBeTruthy();
    }
    const maskable = await centerPixel(ap, '/icons/maskable-512.png');
    expect(maskable.w).toBe(512);
    await other.close(); await anon.close();
  } finally {
    // retour à l'original ; si le logo n'a pas été appliqué, ce nettoyage ne doit pas masquer l'échec réel ci-dessus
    const reset = page.getByRole('button', { name: 'Revenir au logo d’origine' });
    await page.goto('/super');
    await page.getByRole('tab', { name: 'Identité visuelle' }).click();
    if (await reset.isVisible({ timeout: 3000 }).catch(() => false)) {
      await reset.click();
      const pw = page.getByLabel('Mot de passe');
      if (await pw.waitFor({ timeout: 4000 }).then(() => true, () => false)) { await pw.fill(PASSWORD); await page.getByRole('button', { name: 'Confirmer' }).click(); }
      await expect(page.locator('.sidebar img.brand-img')).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByText('logo d’origine', { exact: true })).toBeVisible();
    }
  }
});

test('un étudiant ne voit pas l’onglet et le serveur refuse', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  const r = await page.request.put('/api/brand/logo', { data: { any512: 'x', any192: 'x', maskable512: 'x' } });
  expect(r.status()).toBe(403);
  await page.goto('/super');
  await expect(page.getByRole('tab', { name: 'Identité visuelle' })).toHaveCount(0);
});
