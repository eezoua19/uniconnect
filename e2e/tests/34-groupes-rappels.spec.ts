import { test, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

// Fichiers partagés, gestion d'un groupe, sondage anonyme avec date de fin, rappel créé depuis un message, main levée en appel.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
const EMAILS = [ACCOUNTS.student, 'etudiant2@demo.uniconnect.ci', 'etudiant3@demo.uniconnect.ci'];
const PHONE: BrowserContextOptions = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
const opened: BrowserContext[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((c) => c.close())); });
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const user = (email: string) => db<{ id: number; first_name: string; last_name: string }>('SELECT id, first_name, last_name FROM users WHERE email = ?', email)[0];
const full = (email: string) => { const u = user(email); return `${u.first_name} ${u.last_name}`; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64');

async function enter(browser: Browser, email: string, o: BrowserContextOptions = {}) {
  const ctx = await browser.newContext({ baseURL: BASE, permissions: ['microphone', 'camera'], viewport: { width: 1280, height: 800 }, ...o });
  opened.push(ctx);
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  page.on('dialog', (d) => void d.accept());
  await apiLogin(page, email);
  return page;
}
async function newGroup(p: Page, title: string, emails: string[]) {
  const r = await p.request.post('/api/chat/conversations', { data: { kind: 'group', title, member_ids: emails.map((e) => user(e).id) }, headers: { origin: BASE } });
  return (await r.json()).id as number;
}
const noOverflow = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const accessible = async (p: Page, label: string) => {
  const r = await new AxeBuilder({ page: p }).include('.modal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} → ${v.nodes[0].target}`), label).toEqual([]);
};
const info = (p: Page) => p.getByRole('button', { name: 'Informations sur la discussion' }).click();
const write = async (p: Page, text: string) => { await p.getByLabel('Votre message').fill(text); await p.keyboard.press('Enter'); await expect(p.locator('.msg', { hasText: text }).last()).toBeVisible(); };
/** Ouvre les actions d'un message : au survol sur ordinateur, après un appui sur la bulle sur écran tactile. */
const menu = async (p: Page, text: string) => {
  const m = p.locator('.msg', { hasText: text }).last();
  const more = m.getByRole('button', { name: 'Plus d’actions' });
  if (!(await more.isVisible())) await m.locator('.bubble').click();
  await more.click();
  return m;
};

test('groupe : photo, nom, responsable, ajouter et retirer un membre ; fichiers partagés', async ({ browser }) => {
  test.slow();
  const a = await enter(browser, EMAILS[0]), b = await enter(browser, EMAILS[1], PHONE);
  const errors = [trackErrors(a), trackErrors(b)];
  const conv = await newGroup(a, 'Exposé', [EMAILS[1]]);
  for (const p of [a, b]) { await p.goto(`/chat/${conv}`); await expect(p.getByLabel('Votre message')).toBeVisible(); }
  await a.waitForTimeout(2000);

  // simple membre : il voit, il ne gère pas
  await info(b);
  await expect(b.getByRole('dialog')).toContainText('Créateur');
  await expect(b.getByRole('button', { name: 'Ajouter des membres' })).toHaveCount(0);

  await info(a);
  await a.getByRole('button', { name: 'Renommer' }).click();
  await a.getByLabel('Nom du groupe').fill('Exposé de droit'); await a.keyboard.press('Enter');
  await expect(b.getByRole('dialog', { name: 'Exposé de droit' })).toBeVisible();   // en direct chez l'autre
  await a.getByTestId('group-photo').setInputFiles({ name: 'groupe.png', mimeType: 'image/png', buffer: PNG });
  await expect.poll(() => b.evaluate(() => document.querySelector<HTMLImageElement>('.group-top img')?.naturalWidth ?? 0)).toBeGreaterThan(0);

  await a.getByRole('button', { name: `Gérer ${full(EMAILS[1])}` }).click();
  await a.getByRole('button', { name: 'Nommer responsable' }).click();
  await b.getByRole('button', { name: 'Ajouter des membres' }).click();
  await b.getByLabel('Personne à ajouter').fill(user(EMAILS[2]).last_name);
  await b.getByRole('button', { name: `Ajouter ${full(EMAILS[2])}` }).click();
  await expect(a.getByRole('dialog')).toContainText('3 membres');
  await shot(a, 'groupe-gestion'); await shot(b, 'groupe-gestion-tel'); await noOverflow(b); await accessible(a, 'gestion du groupe');
  await b.getByRole('button', { name: `Gérer ${full(EMAILS[2])}` }).click();
  await b.getByRole('button', { name: 'Retirer du groupe' }).click();
  await expect(a.getByRole('dialog')).toContainText('2 membres');
  for (const p of [a, b]) await p.getByRole('button', { name: 'Fermer' }).click();

  // photo, document, lien : chacun dans son onglet
  const file = a.locator('.chat-compose input[type=file]');
  await file.setInputFiles({ name: 'tableau.png', mimeType: 'image/png', buffer: PNG }); await a.getByRole('group', { name: /Fichiers à envoyer/ }).getByRole('button', { name: /^Envoyer/ }).click(); await expect(a.locator('.bubble-img')).toBeVisible();
  await file.setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') }); await a.getByRole('group', { name: /Fichiers à envoyer/ }).getByRole('button', { name: /^Envoyer/ }).click(); await expect(a.locator('.bubble-file')).toBeVisible();
  await write(a, 'À lire https://exemple.ci/droit avant jeudi');
  await info(b);
  await b.getByRole('tab', { name: 'Photos' }).click();
  await b.getByRole('button', { name: /^Photo de/ }).click();
  await expect(b.getByRole('link', { name: 'Télécharger' })).toBeVisible(); await shot(b, 'partage-photo-tel');
  await b.getByRole('dialog').last().getByRole('button', { name: 'Fermer' }).click();
  await shot(b, 'partage-photos-tel');
  await b.getByRole('tab', { name: 'Documents' }).click(); await expect(b.getByRole('dialog').getByRole('link', { name: /plan\.txt/ })).toBeVisible(); await shot(b, 'partage-docs-tel');
  await b.getByRole('tab', { name: 'Liens' }).click(); await expect(b.getByRole('dialog').getByRole('link', { name: /exemple\.ci\/droit/ })).toBeVisible();
  await noOverflow(b); await accessible(b, 'liens partagés');
  await b.getByRole('button', { name: /^Voir dans la discussion/ }).click();
  await expect(b.locator('.msg.flash')).toContainText('avant jeudi');
  expect(errors.flat()).toEqual([]);
});

test('sondage anonyme avec date de fin ; rappel proposé à partir de l’heure écrite dans le message', async ({ browser }) => {
  test.slow();
  const a = await enter(browser, EMAILS[0]), b = await enter(browser, EMAILS[1], PHONE);
  const errors = [trackErrors(a), trackErrors(b)];
  const conv = await newGroup(a, 'Vote secret', [EMAILS[1]]);
  for (const p of [a, b]) { await p.goto(`/chat/${conv}`); await expect(p.getByLabel('Votre message')).toBeVisible(); }
  await a.waitForTimeout(2000);
  await a.getByRole('button', { name: 'Plus d’options' }).click(); await a.getByRole('button', { name: 'Sondage' }).click();
  await a.getByLabel('Question').fill('Le cours est clair ?'); await a.getByLabel('Choix 1').fill('Oui'); await a.getByLabel('Choix 2').fill('Non');
  await a.getByLabel('Vote anonyme').check();
  const end = await a.evaluate(() => { const d = new Date(Date.now() + 86400_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); });
  await a.getByLabel('Fin du vote (facultatif)').fill(end);
  await shot(a, 'sondage-anonyme-creer'); await accessible(a, 'nouveau sondage');
  await a.getByRole('button', { name: 'Envoyer le sondage' }).click();
  await b.getByRole('radio', { name: /^Non/ }).click();
  await expect(b.getByRole('radio', { name: 'Non, 1 vote' })).toBeChecked();
  await expect(a.getByRole('radio', { name: 'Non, 1 vote' })).not.toBeChecked();
  await a.getByRole('radio', { name: /^Oui/ }).click();   // le vote d'un autre n'efface pas l'affichage du sien
  await expect(b.getByRole('radio', { name: 'Oui, 1 vote' })).toBeVisible(); await expect(b.getByRole('radio', { name: 'Non, 1 vote' })).toBeChecked();
  await expect(a.locator('.poll')).toContainText('vote anonyme'); await expect(a.locator('.poll')).toContainText('Fin du vote');
  await expect(a.locator('.poll')).toContainText('2 votants'); await expect(a.getByRole('button', { name: /voir qui/ })).toHaveCount(0);
  await b.reload(); await expect(b.getByRole('radio', { name: 'Non, 1 vote' })).toBeChecked();
  await shot(b, 'sondage-anonyme-tel');

  // rappel
  await write(a, 'Salle C3 demain à 15h');
  await (await menu(b, 'Salle C3')).getByRole('button', { name: 'Me le rappeler' }).click();
  const tomorrow = await b.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await expect(b.getByLabel('Date et heure du rappel')).toHaveValue(`${tomorrow}T14:30`);
  await b.getByRole('button', { name: /^À l’heure dite/ }).click();
  await expect(b.getByLabel('Date et heure du rappel')).toHaveValue(`${tomorrow}T15:00`);
  await shot(b, 'rappel-tel'); await noOverflow(b); await accessible(b, 'rappel');
  await b.getByRole('button', { name: 'Créer le rappel' }).click();
  await expect(b.getByRole('img', { name: 'Rappel prévu' })).toBeVisible();
  await expect(a.getByRole('img', { name: 'Rappel prévu' })).toHaveCount(0);
  await b.goto('/chat'); await b.getByRole('button', { name: 'Messages favoris' }).click();
  await expect(b.getByRole('dialog')).toContainText('Rappels à venir'); await shot(b, 'rappels-liste-tel');
  await b.getByRole('dialog').getByRole('button', { name: /Salle C3/ }).click();
  await (await menu(b, 'Salle C3')).getByRole('button', { name: 'Modifier le rappel' }).click();
  await b.getByRole('button', { name: 'Supprimer le rappel' }).click();
  await expect(b.getByRole('img', { name: 'Rappel prévu' })).toHaveCount(0);
  expect(db('SELECT 1 FROM message_reminders')).toHaveLength(0);
  expect(errors.flat()).toEqual([]);
});

test('appel de groupe : main levée vue par tous, personne qui parle mise en avant', async ({ browser }) => {
  test.slow();
  const a = await enter(browser, EMAILS[0]), b = await enter(browser, EMAILS[1], PHONE), c = await enter(browser, EMAILS[2]);
  const errors = [a, b, c].map(trackErrors);
  const conv = await newGroup(a, 'Débat', EMAILS.slice(1));
  for (const p of [a, b, c]) { await p.goto(`/chat/${conv}`); await p.waitForTimeout(1200); }
  await a.getByRole('button', { name: /^Appel vocal de groupe/ }).click();
  await b.getByRole('button', { name: 'Rejoindre l’appel de groupe' }).click({ timeout: 30_000 });
  await expect(a.locator('[data-testid="gcall-peer"][data-status="connected"]')).toHaveCount(1, { timeout: 30_000 });

  const first = user(EMAILS[1]).first_name;
  await b.getByRole('button', { name: 'Lever la main' }).click();
  await expect(a.getByRole('dialog', { name: /Appel de groupe/ })).toContainText(`${first} lève la main`);
  // arrivée tardive : la main déjà levée se voit aussi
  await c.getByRole('button', { name: 'Rejoindre', exact: true }).click({ timeout: 30_000 });   // bandeau de la discussion : ne dépend pas de l'instant exact de la sonnerie
  await expect(c.getByRole('img', { name: `${full(EMAILS[1])} lève la main` })).toBeVisible({ timeout: 30_000 });

  // le micro d'essai du navigateur émet un bip par seconde : la vignette s'allume, puis reste éteinte une fois le micro coupé
  const tile = a.getByTestId('gcall-peer').filter({ hasText: full(EMAILS[1]) });
  // Sa propre vignette se base sur le micro local (partout fiable). Celle vue par les autres dépend du son reçu : sans carte son (machine d'intégration continue), le navigateur ne le mesure pas.
  await expect(b.locator('.gcall-tile.is-me')).toHaveClass(/is-speaking/, { timeout: 15_000 });
  if (!process.env.CI) await expect(tile).toHaveClass(/is-speaking/, { timeout: 15_000 });
  await shot(a, 'appel-main'); await shot(b, 'appel-main-tel'); await noOverflow(b);
  await b.getByRole('button', { name: 'Couper le micro' }).click();
  await expect(b.locator('.gcall-tile.is-me')).not.toHaveClass(/is-speaking/, { timeout: 5000 });
  await expect(tile).not.toHaveClass(/is-speaking/, { timeout: 5000 }); await a.waitForTimeout(2500); await expect(tile).not.toHaveClass(/is-speaking/);
  await b.getByRole('button', { name: 'Baisser la main' }).click();
  await expect(a.getByRole('dialog', { name: /Appel de groupe/ })).not.toContainText('lève la main');
  for (const p of [a, b, c]) await p.getByRole('button', { name: 'Quitter l’appel' }).click();
  expect(errors.flat()).toEqual([]);
});
