import { test, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

// Messagerie de groupe : sondage, épinglé, citation, recherche, modifier, transférer, programmer, favoris, et appel de groupe à trois.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
const EMAILS = [ACCOUNTS.student, 'etudiant2@demo.uniconnect.ci', 'etudiant3@demo.uniconnect.ci'];
const PHONE: BrowserContextOptions = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
const opened: BrowserContext[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((c) => c.close())); });
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const user = (email: string) => db<{ id: number; first_name: string; last_name: string }>('SELECT id, first_name, last_name FROM users WHERE email = ?', email)[0];

async function enter(browser: Browser, email: string, o: BrowserContextOptions = {}) {
  const ctx = await browser.newContext({ baseURL: BASE, permissions: ['microphone', 'camera'], viewport: { width: 1280, height: 800 }, ...o });
  opened.push(ctx);
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  await apiLogin(page, email);
  return page;
}
async function newGroup(p: Page, title: string) {
  const r = await p.request.post('/api/chat/conversations', { data: { kind: 'group', title, member_ids: EMAILS.slice(1).map((e) => user(e).id) }, headers: { origin: BASE } });
  return (await r.json()).id as number;
}
const write = async (p: Page, text: string) => { await p.getByLabel('Votre message').fill(text); await p.keyboard.press('Enter'); await expect(p.locator('.msg', { hasText: text }).last()).toBeVisible(); };
const action = async (p: Page, text: string, name: string | RegExp) => {
  const m = p.locator('.msg', { hasText: text }).last();
  await m.hover(); await m.getByRole('button', { name: 'Plus d’actions' }).click();
  await m.getByRole('button', { name }).click();
};
/** Rien ne dépasse de l'écran en largeur. */
const noOverflow = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('sondage, citation, épinglé, modification et recherche : chacun le voit en direct', async ({ browser }) => {
  test.slow();
  const a = await enter(browser, EMAILS[0]), b = await enter(browser, EMAILS[1], PHONE);
  const errors = [trackErrors(a), trackErrors(b)];
  const conv = await newGroup(a, 'Exposé de droit');
  for (const p of [a, b]) { await p.goto(`/chat/${conv}`); await expect(p.getByLabel('Votre message')).toBeVisible(); }
  await a.waitForTimeout(2500);   // connexion temps réel des deux pages

  // sondage
  await a.getByRole('button', { name: 'Plus d’options' }).click();
  await a.getByRole('button', { name: 'Sondage' }).click();
  await a.getByLabel('Question').fill('On se voit quand ?');
  await a.getByLabel('Choix 1').fill('Lundi'); await a.getByLabel('Choix 2').fill('Mardi');
  await a.getByRole('button', { name: 'Envoyer le sondage' }).click();
  await b.getByRole('radio', { name: /^Mardi/ }).click();
  await expect(a.getByRole('radio', { name: 'Mardi, 1 vote' })).toBeVisible();
  await a.getByRole('button', { name: /1 votant/ }).click();
  await expect(a.locator('.poll-who')).toContainText(user(EMAILS[1]).first_name);
  await shot(a, 'sondage'); await shot(b, 'sondage-tel');

  // citer avec @ : la liste propose le nom, Entrée le choisit
  const who = user(EMAILS[1]);
  await a.getByLabel('Votre message').pressSequentially(`Merci @${who.first_name.slice(0, 3)}`);
  await expect(a.getByRole('option', { name: new RegExp(who.last_name) })).toBeVisible();
  await a.keyboard.press('Enter');
  await a.getByLabel('Votre message').pressSequentially('pour hier'); await a.keyboard.press('Enter');
  await expect(b.locator('.msg.cites-me .mention')).toHaveText(`@${who.first_name} ${who.last_name}`);

  // épingler, modifier
  await write(a, 'Salle B12 à 14h'); await action(a, 'Salle B12', 'Épingler');
  await expect(b.getByRole('button', { name: /^Message épinglé : Salle B12/ })).toBeVisible();
  await action(a, 'Salle B12', 'Modifier');
  await a.getByLabel('Votre message').fill('Salle C3 à 15h'); await a.getByRole('button', { name: 'Enregistrer la modification' }).click();
  await expect(b.locator('.msg', { hasText: 'Salle C3 à 15h' })).toContainText('modifié');
  await expect(a.getByLabel('Votre message')).toHaveValue('');
  await noOverflow(b);

  // chercher un vieux message, au-delà de ceux chargés à l'ouverture
  for (let i = 0; i < 70; i++) await a.request.post(`/api/chat/conversations/${conv}/messages`, { data: { body: `remplissage ${i}`, client_id: `remplissage-${conv}-${i}` }, headers: { origin: BASE } });
  await b.reload();
  await expect(b.locator('.msg', { hasText: 'remplissage 69' })).toBeVisible();
  await expect(b.locator('.msg', { hasText: 'Salle C3' })).toHaveCount(0);
  await b.getByRole('button', { name: 'Chercher dans la discussion' }).click();
  await b.getByLabel('Chercher dans cette discussion').fill('salle c3'); await shot(b, 'recherche-tel');
  await b.locator('.conv-hits .hit').first().click();
  await expect(b.locator('.msg.flash', { hasText: 'Salle C3' })).toBeInViewport();
  // remonter à la main
  await b.reload();
  await b.getByRole('button', { name: 'Voir les messages plus anciens' }).click();
  await expect(b.locator('.msg', { hasText: 'Salle C3' })).toHaveCount(1);
  expect(errors.flat()).toEqual([]);
});

test('transférer, garder en favori, programmer un message', async ({ browser }) => {
  const a = await enter(browser, EMAILS[0]);
  const errors = trackErrors(a);
  const conv = await newGroup(a, 'Groupe source');
  await newGroup(a, 'Groupe cible');
  await a.goto(`/chat/${conv}`);
  await write(a, 'Consigne à relayer');
  await action(a, 'Consigne à relayer', 'Transférer');
  await a.getByLabel('Chercher une discussion').fill('cible'); await a.getByRole('checkbox', { name: /Groupe cible/ }).check();
  await a.getByRole('dialog').getByRole('button', { name: 'Transférer' }).click();
  await expect(a.getByText('Message transféré')).toBeVisible();
  expect(db("SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.title = 'Groupe cible' AND m.body = 'Consigne à relayer' AND m.forwarded = 1")).toHaveLength(1);

  await action(a, 'Consigne à relayer', 'Ajouter aux favoris');
  await a.getByRole('button', { name: 'Messages favoris' }).click(); await shot(a, 'favoris');
  await a.getByRole('dialog').getByRole('button', { name: /Consigne à relayer/ }).click();
  await expect(a.locator('.msg.flash')).toContainText('Consigne à relayer');

  await a.getByLabel('Votre message').fill('À demain !');
  await a.getByRole('button', { name: 'Plus d’options' }).click();
  await a.getByRole('button', { name: 'Programmer un message' }).click();
  await expect(a.getByLabel('Message à envoyer')).toHaveValue('À demain !');
  await a.getByRole('button', { name: 'Programmer', exact: true }).click();
  await expect(a.locator('.sched-row')).toContainText('À demain !'); await shot(a, 'programmer');
  const row = db<{ send_at: string }>('SELECT send_at FROM scheduled_messages WHERE conversation_id = ?', conv)[0];
  expect(Math.abs(Date.parse(row.send_at) - Date.now() - 3600_000)).toBeLessThan(120_000);   // « dans une heure » par défaut
  await a.getByRole('button', { name: /^Annuler le message programmé/ }).click();
  await expect(a.locator('.sched-row')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('appel de groupe à trois : tout le monde s’entend, caméra allumée en cours d’appel, départ', async ({ browser }) => {
  test.slow();
  const pages = [await enter(browser, EMAILS[0]), await enter(browser, EMAILS[1]), await enter(browser, EMAILS[2], PHONE)];
  const [a, b, c] = pages;
  const errors = pages.map(trackErrors);
  const conv = await newGroup(a, 'Révisions');
  await a.goto(`/chat/${conv}`); await b.goto('/'); await c.goto(`/chat/${conv}`);   // b est ailleurs dans l'application
  for (const p of pages) await p.waitForTimeout(1500);
  await a.getByRole('button', { name: /^Appel vocal de groupe/ }).click();
  await expect(a.getByRole('dialog', { name: /Appel de groupe/ })).toContainText('En attente des autres');
  await b.getByRole('button', { name: 'Rejoindre l’appel de groupe' }).click({ timeout: 30_000 });
  await c.getByRole('button', { name: 'Ignorer l’appel de groupe' }).click();
  await c.getByRole('button', { name: 'Rejoindre', exact: true }).click();   // a changé d'avis : bandeau de la discussion
  for (const p of pages) await expect(p.locator('[data-testid="gcall-peer"][data-status="connected"]')).toHaveCount(2, { timeout: 30_000 });
  // le son est réellement joué, pas seulement reçu : le temps de lecture de chaque participant avance
  for (const p of pages) await expect.poll(() => p.evaluate(async () => {
    const els = [...document.querySelectorAll<HTMLAudioElement>('.gcall audio')]; const t = els.map((e) => e.currentTime);
    await new Promise((r) => setTimeout(r, 500));
    return els.filter((e, i) => !e.paused && !e.muted && e.currentTime > t[i]).length;
  }), { timeout: 20_000 }).toBe(2);
  await shot(a, 'groupe-ordi'); await shot(c, 'groupe-tel'); await noOverflow(c);

  await b.getByRole('button', { name: 'Allumer la caméra' }).click();
  for (const p of [a, c]) await expect.poll(() => p.evaluate(() => document.querySelector<HTMLVideoElement>('.gcall-tile:not(.is-me) video')?.videoWidth ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
  await shot(a, 'groupe-camera'); await shot(c, 'groupe-camera-tel');
  await c.getByRole('button', { name: 'Couper le micro' }).click();
  await expect(a.locator('.gcall-name svg')).toHaveCount(1);
  await a.getByRole('button', { name: 'Réduire l’appel' }).click();
  await expect(a.getByLabel('Votre message')).toBeVisible(); await shot(a, 'groupe-reduit');

  await b.getByRole('button', { name: 'Quitter l’appel' }).click();
  await expect(c.getByTestId('gcall-peer')).toHaveCount(1);
  await c.close(); await expect(a.getByRole('dialog', { name: /Appel de groupe/ })).toContainText('En attente des autres');
  await a.getByRole('button', { name: 'Quitter l’appel' }).click();
  await expect(a.locator('.chat-messages')).toContainText(/Appel vocal de groupe · .* · 3 participants/);
  expect(errors.flat()).toEqual([]);
});
