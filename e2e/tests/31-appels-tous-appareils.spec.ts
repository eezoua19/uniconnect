import { test, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { ACCOUNTS, apiLogin, db, trackErrors } from './helpers';

// Appels sur tous les appareils : pivoter même réduit, partage net, repli « montrer une image » quand le téléphone ne sait pas partager l'écran.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen'] } });

const PEER = 'etudiant2@demo.uniconnect.ci';
const ANDROID: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' };

// chaque test repart sans fenêtre ouverte : une ancienne page ne doit ni sonner ni occuper la ligne
const opened: BrowserContext[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((c) => c.close())); });

async function call(browser: Browser, video: boolean, other: BrowserContextOptions = {}) {
  const mk = async (email: string, o: BrowserContextOptions) => {
    const ctx = await browser.newContext({ baseURL: 'http://localhost:4101', permissions: ['microphone', 'camera'], viewport: { width: 1280, height: 800 }, ...o });
    opened.push(ctx);
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
    await apiLogin(page, email);
    return page;
  };
  const a = await mk(ACCOUNTS.student, {}), b = await mk(PEER, other);
  const peerId = db<{ id: number }>('SELECT id FROM users WHERE email = ?', PEER)[0].id;
  const r = await a.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: peerId }, headers: { origin: 'http://localhost:4101' } });
  const conv = (await r.json()).id as number;
  for (const p of [a, b]) { await p.goto(`/chat/${conv}`); await expect(p.getByRole('button', { name: /Appel vocal avec/ })).toBeVisible(); }
  // la connexion temps réel s'établit après l'affichage, plus lentement sur une machine chargée : attendre, et rappeler si l'autre n'était pas encore joignable
  for (const p of [a, b]) await expect(p.getByText('en ligne', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const start = a.getByRole('button', { name: video ? /Appel vidéo avec/ : /Appel vocal avec/ }), answer = b.getByRole('alertdialog').getByRole('button', { name: /Répondre à/ });
  for (let i = 0; i < 4; i++) {
    if (await start.isEnabled()) await start.click();
    if (await answer.waitFor({ timeout: 8000 }).then(() => true, () => false)) break;
  }
  await answer.click();
  for (const p of [a, b]) await expect(p.locator('.call-status').filter({ hasText: /\d\d:\d\d/ })).toBeVisible({ timeout: 20_000 });
  return { a, b };
}
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

/** Fenêtre et boutons entièrement dans l'écran, boutons qui ne se chevauchent pas. */
async function fits(p: Page, label: string) {
  await p.waitForTimeout(250);
  const bad = await p.evaluate(() => {
    const out: string[] = []; const panel = document.querySelector('.call-panel')!; const r = panel.getBoundingClientRect();
    const inside = (x: DOMRect, o: { left: number; top: number; right: number; bottom: number }) => x.left >= o.left - 1 && x.top >= o.top - 1 && x.right <= o.right + 1 && x.bottom <= o.bottom + 1;
    if (!inside(r, { left: 0, top: 0, right: innerWidth, bottom: innerHeight })) out.push(`fenêtre hors écran ${JSON.stringify(r)}`);
    const bs = [...panel.querySelectorAll('.call-controls button')].map((b) => ({ n: b.getAttribute('aria-label'), r: b.getBoundingClientRect() }));
    for (const b of bs) if (!inside(b.r, r)) out.push(`« ${b.n} » dépasse`);
    bs.forEach((x, i) => bs.slice(i + 1).forEach((y) => { if (x.r.left < y.r.right - 1 && y.r.left < x.r.right - 1 && x.r.top < y.r.bottom - 1 && y.r.top < x.r.bottom - 1) out.push(`« ${x.n} » sur « ${y.n} »`); }));
    return out;
  });
  expect(bad, label).toEqual([]);
}
/** L'image pivotée reste centrée dans sa zone et n'en sort pas. */
async function centered(p: Page) {
  const s = (await p.locator('.call-stage').boundingBox())!, v = (await p.locator('video.call-remote').boundingBox())!;
  expect(Math.abs(s.x + s.width / 2 - v.x - v.width / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(s.y + s.height / 2 - v.y - v.height / 2)).toBeLessThanOrEqual(2);
  expect(v.width).toBeLessThanOrEqual(s.width + 2); expect(v.height).toBeLessThanOrEqual(s.height + 2);
}

const SIZES = { ordinateur: [1280, 800], tablette: [820, 1180], telephone: [390, 844], petit: [320, 568], paysage: [844, 390] } as const;

test('pivoter l’appel vidéo, en grand et réduit, sur toutes les tailles d’écran', async ({ browser }) => {
  test.slow();
  const { a, b } = await call(browser, true);
  const errors = trackErrors(b);
  for (const [name, [width, height]] of Object.entries(SIZES)) {
    await b.setViewportSize({ width, height });
    await fits(b, `${name} grand`); await shot(b, `${name}-grand`);
    await b.getByRole('button', { name: /Pivoter l’image reçue/ }).click();
    await expect(b.locator('video.call-remote.rot-90')).toBeVisible(); await centered(b);
    await b.getByRole('button', { name: 'Réduire l’appel' }).click();
    const mini = b.locator('.call-panel.is-mini');
    await fits(b, `${name} réduit pivoté`); await centered(b); await shot(b, `${name}-reduit-pivote`);
    const tall = (await mini.boundingBox())!; expect(tall.height).toBeGreaterThan(tall.width);
    await mini.getByRole('button', { name: /Pivoter/ }).click();   // 180° : la fenêtre redevient large
    await fits(b, `${name} réduit`); await centered(b); await shot(b, `${name}-reduit`);
    const wide = (await mini.boundingBox())!; expect(wide.width).toBeGreaterThan(wide.height);
    await mini.getByRole('button', { name: /Pivoter/ }).click(); await mini.getByRole('button', { name: /Pivoter/ }).click();
    await expect(b.locator('video.call-remote[class*="rot-"]')).toHaveCount(0);
    await mini.getByRole('button', { name: 'Agrandir l’appel' }).click();
  }
  // déplacée dans un coin, pivotée puis agrandie : jamais hors de l'écran, et elle reprend sa place
  await b.setViewportSize({ width: 1280, height: 800 });
  const home = (await b.locator('.call-panel').boundingBox())!;
  await b.getByRole('button', { name: 'Réduire l’appel' }).click();
  const box = (await b.locator('.is-mini').boundingBox())!;
  await b.mouse.move(box.x + 12, box.y + 12); await b.mouse.down(); await b.mouse.move(640, 795, { steps: 6 }); await b.mouse.up();
  await b.locator('.is-mini').getByRole('button', { name: /Pivoter/ }).click();
  await fits(b, 'déplacée puis pivotée');
  await b.getByRole('button', { name: 'Agrandir l’appel' }).click();
  const after = (await b.locator('.call-panel').boundingBox())!;
  expect(Math.abs(after.x - home.x) + Math.abs(after.y - home.y)).toBeLessThanOrEqual(2);
  await a.getByRole('button', { name: 'Raccrocher' }).click();
  expect(errors).toEqual([]);
});

test('appel vocal réduit : la fenêtre pivote aussi', async ({ browser }) => {
  const { a, b } = await call(browser, false, ANDROID);
  await b.getByRole('button', { name: 'Réduire l’appel' }).click();
  await fits(b, 'vocal réduit');
  await b.getByRole('button', { name: 'Pivoter la fenêtre d’appel' }).click();
  const r = (await b.locator('.is-mini').boundingBox())!; expect(r.height).toBeGreaterThan(r.width);
  await fits(b, 'vocal réduit pivoté'); await shot(b, 'vocal-reduit-pivote');
  await a.getByRole('button', { name: 'Raccrocher' }).click();
});

test('écran d’un ordinateur reçu sur un téléphone : net, zoom, boutons masquables, puis caméra rendue', async ({ browser }) => {
  const { a, b } = await call(browser, true, ANDROID);
  await a.getByRole('button', { name: 'Partager mon écran' }).click();
  const remote = b.locator('video.call-remote.is-screen');
  await expect(remote).toBeVisible({ timeout: 15_000 });
  const src = await a.evaluate(() => screen.width * devicePixelRatio);
  await expect.poll(() => remote.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 25_000 }).toBeGreaterThanOrEqual(Math.min(1280, src) - 2);
  await fits(b, 'partage reçu en portrait'); await shot(b, 'telephone-partage-recu');
  await b.getByRole('button', { name: /Pivoter l’image reçue/ }).click(); await centered(b); await shot(b, 'telephone-partage-pivote');
  await b.getByRole('button', { name: /Agrandir les détails/ }).click();
  await expect(b.getByRole('button', { name: /zoom actuel × 2,0/ })).toBeVisible();
  expect((await remote.boundingBox())!.height).toBeGreaterThan(844 * 1.5);
  await shot(b, 'telephone-partage-zoom');
  await b.getByRole('button', { name: /Agrandir les détails/ }).click(); await b.getByRole('button', { name: /Agrandir les détails/ }).click();
  await expect(b.getByRole('button', { name: /zoom actuel × 1,0/ })).toBeVisible();
  // un toucher masque les boutons, un autre les rend ; un double toucher agrandit
  await b.touchscreen.tap(195, 300); await expect(b.locator('.call-panel.is-bare')).toHaveCount(1);
  await expect(b.locator('.call-controls')).toHaveCSS('opacity', '0');
  await b.waitForTimeout(500);
  await b.touchscreen.tap(195, 300); await expect(b.locator('.call-panel.is-bare')).toHaveCount(0);
  await b.waitForTimeout(500);
  await b.touchscreen.tap(195, 300); await b.touchscreen.tap(195, 300);
  await expect(b.getByRole('button', { name: /zoom actuel × 2,5/ })).toBeVisible();
  await b.setViewportSize({ width: 844, height: 390 }); await fits(b, 'partage reçu en paysage'); await shot(b, 'paysage-partage');
  await a.getByRole('button', { name: 'Arrêter le partage d’écran' }).click();
  await expect(b.locator('video.call-remote.is-screen')).toHaveCount(0);
  const frames = () => b.locator('video.call-remote').evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
  const n = await frames(); await expect.poll(frames, { timeout: 10_000 }).toBeGreaterThan(n + 5);   // la caméra est revenue
  await a.getByRole('button', { name: 'Raccrocher' }).click();
});

test('téléphone Android : montre des captures en pleine définition, passe de l’une à l’autre, puis arrête', async ({ browser }) => {
  const { a, b } = await call(browser, false, ANDROID);
  const errors = trackErrors(b);
  await expect(b.getByRole('button', { name: 'Partager mon écran' })).toHaveCount(0);   // jamais de bouton qui échouerait
  await expect(b.getByRole('button', { name: 'Présenter un document ou une image' })).toBeVisible();
  const png = async (w: number, h: number, text: string) => Buffer.from(await b.evaluate(([w, h, text]) => {
    const c = document.createElement('canvas'); c.width = w as number; c.height = h as number; const x = c.getContext('2d')!;
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#123'; x.font = '34px sans-serif';
    for (let i = 1; i < (h as number) / 60; i++) x.fillText(`${text} : ligne ${i} du cours de bases de données`, 40, i * 60);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, text] as const), 'base64');
  await b.getByTestId('call-images').setInputFiles([{ name: '1.png', mimeType: 'image/png', buffer: await png(1080, 2400, 'Capture 1') }, { name: '2.png', mimeType: 'image/png', buffer: await png(1600, 900, 'Photo 2') }]);
  await expect(b.locator('.call-status')).toContainText('Vous présentez (page 1 sur 2)', { timeout: 15_000 });
  await expect(a.locator('.call-status')).toContainText('présente un document');
  const size = () => a.locator('video.call-remote').evaluate((v: HTMLVideoElement) => `${v.videoWidth}x${v.videoHeight}`);
  await expect.poll(size, { timeout: 25_000 }).toBe('1080x2400');
  await fits(b, 'téléphone qui montre'); await shot(b, 'telephone-montre'); await a.waitForTimeout(1500); await shot(a, 'ordinateur-recoit-image');
  await b.getByRole('button', { name: 'Page suivante' }).click();
  await expect.poll(size, { timeout: 25_000 }).toBe('1600x900');
  await b.getByRole('button', { name: 'Arrêter la présentation' }).click();
  await expect(a.locator('.call-status')).not.toContainText('présente un document');
  // un fichier illisible est expliqué pendant l'appel, qui continue
  await b.getByTestId('call-images').setInputFiles([{ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('pas une image') }]);
  await expect(b.locator('.call-status')).toContainText('n’a pas pu être ouvert');
  await b.getByRole('button', { name: 'Raccrocher' }).click();
  expect(errors).toEqual([]);
});

/** PDF minimal de deux pages (texte noir sur fond blanc), assez valide pour pdf.js. */
function pdf2(): Buffer {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
    '', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = (t: string) => { const s = `BT /F1 40 Tf 50 700 Td (${t}) Tj ET`; return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`; };
  objs[4] = stream('Cours de bases de donnees - page 1'); objs[5] = stream('Page 2 : les jointures');
  let out = '%PDF-1.4\n'; const off: number[] = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

test('téléphone : présente un PDF page par page, et le point laser est vu en direct par l’autre', async ({ browser }) => {
  const { a, b } = await call(browser, false, ANDROID);
  const errors = trackErrors(b);
  await b.getByTestId('call-images').setInputFiles([{ name: 'cours.pdf', mimeType: 'application/pdf', buffer: pdf2() }]);
  await expect(b.locator('.call-status')).toContainText('Vous présentez (page 1 sur 2)', { timeout: 20_000 });
  await expect(a.locator('.call-status')).toContainText('présente un document');
  const size = () => a.locator('video.call-remote').evaluate((v: HTMLVideoElement) => v.videoWidth > 0 ? v.videoHeight / v.videoWidth : 0);
  await expect.poll(size, { timeout: 25_000 }).toBeGreaterThan(1.2);   // page portrait (600 × 800)
  await b.getByRole('button', { name: 'Page suivante' }).click();
  await expect(b.locator('.call-status')).toContainText('(page 2 sur 2)');
  // le point laser : rouge chez l'autre tant que le doigt est posé, disparu ensuite
  const red = () => a.locator('video.call-remote').evaluate((v: HTMLVideoElement) => {
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d')!; x.drawImage(v, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 70 && d[i + 2] < 70) n++;
    return n;
  });
  expect(await red()).toBe(0);
  const pad = (await b.locator('.laser-pad').boundingBox())!;
  await b.mouse.move(pad.x + pad.width / 2, pad.y + pad.height / 2); await b.mouse.down();
  await expect.poll(red, { timeout: 15_000 }).toBeGreaterThan(50);
  await shot(a, 'ordinateur-voit-le-laser'); await shot(b, 'telephone-presente');
  await b.mouse.up();
  await expect.poll(red, { timeout: 15_000 }).toBe(0);
  await b.getByRole('button', { name: 'Arrêter la présentation' }).click();
  await expect(a.locator('.call-status')).not.toContainText('présente un document');
  await b.getByRole('button', { name: 'Raccrocher' }).click();
  expect(errors).toEqual([]);
});

/** Le son est VRAIMENT joué chez l'autre : l'élément audio avance, et de l'énergie sonore est reçue (le micro de test émet un bip). */
async function hears(p: Page, who: string) {
  const audio = p.getByTestId('call-audio');
  const t = () => audio.evaluate((a: HTMLAudioElement) => (a.paused ? -1 : a.currentTime));
  await expect.poll(t, { timeout: 15_000, message: `${who} n'entend rien : le son reste à l'arrêt` }).toBeGreaterThan(0.5);
  const before = await t(); await p.waitForTimeout(1200);
  expect(await t(), `${who} : le son avance`).toBeGreaterThan(before + 0.5);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.muted || a.volume === 0), `${who} : son coupé`).toBe(false);
  expect(await audio.evaluate((a: HTMLAudioElement) => (a.srcObject as MediaStream).getAudioTracks().length)).toBe(1);
}
for (const [name, video, other] of [['vocal, ordinateurs', false, {}], ['vidéo, ordinateurs', true, {}], ['vocal, vers un téléphone', false, ANDROID], ['vidéo, vers un téléphone', true, ANDROID]] as const) {
  test(`on s'entend dans les deux sens : ${name}`, async ({ browser }) => {
    const { a, b } = await call(browser, video, other);
    await hears(a, 'l’appelant'); await hears(b, 'la personne appelée');
    if (!video) {   // le son reste là en réduisant puis en partageant (voie vidéo réservée)
      await b.getByRole('button', { name: 'Réduire l’appel' }).click(); await hears(b, 'appel réduit');
      await b.getByRole('button', { name: 'Agrandir l’appel' }).click();
      if (!other || !('isMobile' in other)) { await a.getByRole('button', { name: 'Partager mon écran' }).click(); await expect(a.locator('.call-status')).toContainText('Vous partagez'); await hears(b, 'pendant le partage'); }
    }
    await a.getByRole('button', { name: 'Raccrocher' }).click();
  });
}
