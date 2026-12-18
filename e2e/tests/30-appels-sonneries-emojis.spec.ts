import { test, expect, type Browser, type Page } from '@playwright/test';
import { ACCOUNTS, apiLogin, db, trackErrors } from './helpers';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

// Partage d'écran, fenêtre réduite, pivotement, sonneries au choix et emojis : deux vrais navigateurs, micro/caméra/écran de test fournis par Chrome.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--auto-accept-this-tab-capture'] }, permissions: ['microphone', 'camera'] });

const ME = ACCOUNTS.student, PEER = 'etudiant2@demo.uniconnect.ci';

async function setup(browser: Browser, opts: { initScript?: () => void } = {}) {
  const mk = async (email: string, vp = { width: 1280, height: 800 }) => {
    const ctx = await browser.newContext({ baseURL: 'http://localhost:4101', permissions: ['microphone', 'camera'], viewport: vp });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
    if (opts.initScript) await page.addInitScript(opts.initScript);
    await apiLogin(page, email);
    return { ctx, page };
  };
  const a = await mk(ME), b = await mk(PEER);
  const peerId = db<{ id: number }>('SELECT id FROM users WHERE email = ?', PEER)[0].id;
  const r = await a.page.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: peerId }, headers: { origin: 'http://localhost:4101' } });
  const conv = (await r.json()).id as number;
  for (const p of [a.page, b.page]) await p.goto(`/chat/${conv}`);
  for (const p of [a.page, b.page]) await expect(p.getByRole('button', { name: /Appel vocal avec/ })).toBeVisible();
  await a.page.waitForTimeout(2500);
  return { a, b, conv };
}
const clock = (p: Page) => p.locator('.call-status').filter({ hasText: /\d\d:\d\d/ });
async function connect(a: Page, b: Page, video: boolean) {
  await a.getByRole('button', { name: video ? /Appel vidéo avec/ : /Appel vocal avec/ }).click();
  await b.getByRole('alertdialog').getByRole('button', { name: /Répondre à/ }).click();
  await expect(clock(a)).toBeVisible({ timeout: 20_000 });
  await expect(clock(b)).toBeVisible({ timeout: 20_000 });
}

test('partage d’écran pendant un appel vocal : reçu net et en entier, puis arrêté', async ({ browser }) => {
  const { a, b } = await setup(browser);
  const errors = trackErrors(a.page);
  await connect(a.page, b.page, false);
  await a.page.getByRole('button', { name: 'Partager mon écran' }).click();
  await expect(a.page.locator('.call-status')).toContainText('Vous partagez votre écran', { timeout: 15_000 });
  await expect(b.page.locator('.call-status')).toContainText('partage son écran');
  const remote = b.page.locator('video.call-remote.is-screen');
  await expect(remote).toBeVisible();
  // des images arrivent vraiment, en définition suffisante pour lire du texte
  await expect.poll(() => remote.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThanOrEqual(640);
  await expect(remote).toHaveCSS('object-fit', 'contain');
  await a.page.getByRole('button', { name: 'Arrêter le partage d’écran' }).click();
  await expect(b.page.locator('.call-status')).not.toContainText('partage son écran');
  await expect(a.page.locator('.call-status')).not.toContainText('Vous partagez');
  await a.page.getByRole('button', { name: 'Raccrocher' }).click();
  expect(errors).toEqual([]);
});

test('fenêtre réduite déplaçable qui reste à l’écran quand on pivote l’appareil, et image pivotée', async ({ browser }) => {
  const { a, b } = await setup(browser);
  await connect(a.page, b.page, true);
  await expect(b.page.locator('video.call-remote')).toBeVisible();
  await b.page.getByRole('button', { name: /Pivoter l’image reçue/ }).click();
  await expect(b.page.locator('video.call-remote.rot-90')).toBeVisible();
  const stage = (await b.page.locator('.call-stage').boundingBox())!, vid = (await b.page.locator('video.call-remote.rot-90').boundingBox())!;
  expect(vid.width).toBeLessThanOrEqual(stage.width + 1); expect(vid.height).toBeLessThanOrEqual(stage.height + 1);
  await b.page.getByRole('button', { name: /Pivoter l’image reçue/ }).click({ clickCount: 3 });   // 180°, 270°, puis 0°
  await expect(b.page.locator('video.call-remote.rot-90, video.call-remote.rot-180, video.call-remote.rot-270')).toHaveCount(0);

  await b.page.getByRole('button', { name: 'Réduire l’appel' }).click();
  const mini = b.page.locator('.call-panel.is-mini');
  await expect(mini).toBeVisible();
  await expect(clock(b.page)).toBeVisible();
  const box0 = (await mini.boundingBox())!;
  await b.page.mouse.move(box0.x + 20, box0.y + 20); await b.page.mouse.down(); await b.page.mouse.move(box0.x - 300, box0.y - 200, { steps: 8 }); await b.page.mouse.up();
  const box1 = (await mini.boundingBox())!;
  expect(box1.x).toBeLessThan(box0.x - 100);
  // pivoter l'appareil : la fenêtre ne sort jamais de l'écran
  await b.page.setViewportSize({ width: 640, height: 320 });
  const box2 = (await mini.boundingBox())!;
  expect(box2.x).toBeGreaterThanOrEqual(0); expect(box2.y).toBeGreaterThanOrEqual(0);
  expect(box2.x + box2.width).toBeLessThanOrEqual(640 + 1); expect(box2.y + box2.height).toBeLessThanOrEqual(320 + 1);
  await mini.getByRole('button', { name: 'Couper le micro' }).click();
  await expect(mini.getByRole('button', { name: 'Réactiver le micro' })).toBeVisible();
  await b.page.setViewportSize({ width: 320, height: 640 });
  const box3 = (await mini.boundingBox())!;
  expect(box3.x + box3.width).toBeLessThanOrEqual(320 + 1); expect(box3.y + box3.height).toBeLessThanOrEqual(640 + 1);
  await mini.getByRole('button', { name: 'Agrandir l’appel' }).click();
  await expect(b.page.locator('.call-panel.is-mini')).toHaveCount(0);
  await b.page.getByRole('button', { name: 'Raccrocher' }).click();
});

function wav(seconds = 0.6) {
  const rate = 8000, n = Math.floor(rate * seconds), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
  return buf;
}

test('sonnerie : numéro libre, fichier audio personnel, et c’est elle qui sonne à l’appel', async ({ browser }) => {
  const { a, b } = await setup(browser, { initScript: () => {
    (window as any).__played = [] as any[];
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) { (window as any).__played.push({ loop: this.loop, src: this.src.slice(0, 5) }); return orig.call(this); };
  } });
  await b.page.goto('/profil');
  await b.page.getByRole('tab', { name: 'Notifications' }).click();
  const card = b.page.locator('#sonnerie');
  await expect(card).toContainText('Classique');
  await card.getByRole('button', { name: 'Marimba' }).click();
  await expect(card).toContainText('Marimba');
  await card.getByLabel('Numéro de sonnerie').fill('4242');
  await expect(card).toContainText('Sonnerie n°4242');
  await card.getByRole('button', { name: 'Suivante' }).click();
  await expect(card).toContainText('Sonnerie n°4243');
  expect(await b.page.evaluate(() => JSON.parse(localStorage.getItem('uc-ringtone')!))).toEqual({ kind: 'builtin', seed: 4243 });
  // fichier de l'appareil, d'où qu'il vienne : refus d'un non-son, acceptation d'un vrai son
  await card.locator('input[type=file]').setInputFiles({ name: 'faux.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ceci n’est pas un son') });
  await expect(b.page.getByText(/pas un son|ne se charge pas/)).toBeVisible({ timeout: 10_000 });
  await card.locator('input[type=file]').setInputFiles({ name: 'ma-sonnerie.wav', mimeType: 'audio/wav', buffer: wav() });
  await expect(card).toContainText('Mon fichier : ma-sonnerie');
  await b.page.reload();
  await b.page.getByRole('tab', { name: 'Notifications' }).click();
  await expect(b.page.locator('#sonnerie')).toContainText('Mon fichier : ma-sonnerie');
  await b.page.evaluate(() => { (window as any).__played.length = 0; });
  await b.page.waitForTimeout(2500);   // la connexion temps réel se rétablit après le rechargement
  // appel entrant : le fichier choisi est joué en boucle
  // (machine lente : la reconnexion temps réel du destinataire peut prendre un moment, on retente l'appel)
  const ring = b.page.getByRole('alertdialog');
  for (let essai = 0; essai < 4 && !(await ring.isVisible()); essai++) {
    await a.page.getByRole('button', { name: /Appel vocal avec/ }).click();
    await ring.waitFor({ state: 'visible', timeout: 8000 }).catch(async () => {
      await a.page.getByRole('button', { name: 'Fermer le message' }).click({ timeout: 2000 }).catch(() => undefined);
      await a.page.waitForTimeout(1500);
    });
  }
  await expect(ring).toBeVisible();
  await expect.poll(() => b.page.evaluate(() => (window as any).__played.some((p: any) => p.loop && p.src === 'blob:'))).toBe(true);
  await b.page.getByRole('button', { name: /Refuser l’appel/ }).click();
  // retour à la sonnerie par défaut
  await b.page.getByRole('button', { name: 'Retirer mon fichier' }).click();
  await expect(b.page.locator('#sonnerie')).toContainText('Classique');
});

test('emojis : catalogue complet filtré selon l’appareil, par catégories, avec récents', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/chat');
  await page.locator('.chat-item', { hasText: 'Fatou Bamba' }).click();
  await page.getByRole('button', { name: 'Émojis' }).click();
  const panel = page.locator('.emoji-full');
  await expect(panel.getByRole('tab')).not.toHaveCount(0);
  await expect(panel.getByText('Chargement…')).toHaveCount(0, { timeout: 20_000 });   // le catalogue se construit après l'ouverture (plus lent sur une machine chargée)
  await expect.poll(() => panel.getByRole('tab').count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const tabs = await panel.getByRole('tab').count();
  if (await panel.getByRole('tab', { name: 'Visages' }).count()) {
    // appareil qui sait dessiner les emojis : catalogue complet par catégories
    expect(tabs).toBeGreaterThanOrEqual(8);
    await panel.getByRole('tab', { name: 'Nourriture' }).click();
    expect(await panel.locator('.emoji-grid button').count()).toBeGreaterThan(60);
    await panel.getByRole('tab', { name: 'Symboles' }).click();
    expect(await panel.locator('.emoji-grid button').count()).toBeGreaterThan(100);
    await panel.getByRole('tab', { name: 'Visages' }).click();
    expect(await panel.locator('.emoji-grid button').count()).toBeGreaterThan(100);
  } else {
    // machine sans police d'emojis complète (serveur d'intégration) : seuls les emojis que l'appareil dessine sont proposés, jamais un sélecteur vide
    expect(tabs).toBeGreaterThanOrEqual(2);
    await panel.getByRole('tab').nth(1).click();
    expect(await panel.locator('.emoji-grid button').count()).toBeGreaterThanOrEqual(1);
  }
  await panel.locator('.emoji-grid button').first().click();
  await expect(page.getByRole('textbox', { name: 'Votre message' })).not.toHaveValue('');
  await panel.getByRole('tab', { name: 'Récents' }).click();
  await expect(panel.locator('.emoji-grid button')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('retour dans l’application : la caméra coupée par le système est rouverte et l’image repart chez l’autre', async ({ browser }) => {
  const { a, b } = await setup(browser, { initScript: () => {
    // garde les pistes caméra ouvertes, pour les couper comme le fait un téléphone en arrière-plan
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    (window as any).cams = [];
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); (window as any).cams.push(...s.getVideoTracks()); return s; };
  } });
  await connect(a.page, b.page, true);
  const back = () => a.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const cams = () => a.page.evaluate(() => (window as any).cams.map((t: MediaStreamTrack) => t.readyState));
  expect(await cams()).toEqual(['live']);
  await back(); await a.page.waitForTimeout(1500);
  expect(await cams(), 'caméra intacte : on n’y touche pas').toEqual(['live']);

  await a.page.evaluate(() => (window as any).cams[0].stop());
  await back();
  await expect.poll(cams, { timeout: 10_000 }).toEqual(['ended', 'live']);
  const remote = b.page.locator('video.call-remote');
  const frames = () => remote.evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
  await b.page.waitForTimeout(1500);
  const n = await frames();
  await expect.poll(frames, { timeout: 10_000 }).toBeGreaterThan(n + 5);

  // caméra coupée volontairement : le retour dans l'application ne la rallume pas
  await a.page.getByRole('button', { name: 'Couper la caméra' }).click();
  await a.page.evaluate(() => (window as any).cams[1].stop());
  await back(); await a.page.waitForTimeout(1500);
  expect(await cams()).toEqual(['ended', 'ended']);
  await a.page.getByRole('button', { name: 'Raccrocher' }).click();
});

test('application fermée : l’appel attend, et sonne dès qu’on ouvre UniConnect', async ({ browser }) => {
  const { a, b, conv } = await setup(browser);
  await b.page.goto('about:blank'); await a.page.waitForTimeout(1000);
  // appareil abonné aux notifications (adresse locale injoignable : rien ne sort de la machine de test)
  const d = new DatabaseSync('.e2e-data/e2e.db'); d.exec('PRAGMA busy_timeout = 5000');
  const keys = crypto.createECDH('prime256v1'); keys.generateKeys();
  try {
    d.prepare('INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth) SELECT id, ?, ?, ? FROM users WHERE email = ?')
      .run('https://127.0.0.1:9/appel', keys.getPublicKey().toString('base64url'), crypto.randomBytes(16).toString('base64url'), PEER);
    await a.page.getByRole('button', { name: /Appel vocal avec/ }).click();
    await expect(a.page.getByRole('button', { name: 'Raccrocher' })).toBeVisible();
    await b.page.goto(`/chat/${conv}`);
    await b.page.getByRole('alertdialog').getByRole('button', { name: /Répondre à/ }).click({ timeout: 25_000 });
    await expect(clock(a.page)).toBeVisible({ timeout: 20_000 });
    await a.page.getByRole('button', { name: 'Raccrocher' }).click();
  } finally { d.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run('https://127.0.0.1:9/appel'); d.close(); }
});
