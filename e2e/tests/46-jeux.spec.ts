import { test, expect, type Browser, type Page } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

// Onglet « Jeux » : jeux solo (score enregistré, accès clavier), duel en temps réel entre deux étudiants, contenus ajoutés par un enseignant.
const OTHER = 'etudiant2@demo.uniconnect.ci';
const headers = { origin: BASE };
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const consent = (p: Page) => p.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
async function as(browser: Browser, email: string, size = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: size, hasTouch: size.width < 700, isMobile: size.width < 700 });
  const page = await ctx.newPage(); const errors = trackErrors(page);
  await consent(page); await apiLogin(page, email);
  return { ctx, page, errors };
}
const mine = (email: string) => db<{ n: number }>('SELECT COUNT(*) AS n FROM game_scores s JOIN users u ON u.id = s.user_id WHERE u.email = ? AND s.multiplayer = 0', email)[0].n;

test('quiz éclair : dix questions jouées au toucher, résultat affiché et score enregistré', async ({ browser }) => {
  const { ctx, page: a, errors } = await as(browser, ACCOUNTS.student);
  const before = mine(ACCOUNTS.student);
  await a.goto('/jeux');
  await expect(a.getByRole('heading', { name: 'Jeux', level: 1 })).toBeVisible();
  await expect(a.getByRole('link', { name: /Duel à deux/ })).toBeVisible();
  await expect(a.getByRole('link', { name: /Escape game de révision/ })).toBeVisible();
  await shot(a, 'jeux-accueil-telephone');
  await a.getByRole('link', { name: /Quiz éclair/ }).click();
  await a.getByRole('button', { name: 'Commencer' }).click();
  for (let i = 1; i <= 10; i++) {
    await expect(a.getByText(`Question ${i} sur 10`)).toBeVisible();
    await a.locator('.game-choice').first().click();
    await expect(a.locator('.game-choice.is-right')).toHaveCount(1);          // la bonne réponse est révélée après le choix
    if (i === 1) await shot(a, 'jeux-quiz-reponse');
    await a.getByRole('button', { name: i === 10 ? 'Voir mon résultat' : 'Question suivante' }).click();
  }
  await expect(a.getByText('Résultat')).toBeVisible();
  await expect(a.getByText(/points$/).first()).toBeVisible();
  await shot(a, 'jeux-resultat');
  await expect.poll(() => mine(ACCOUNTS.student)).toBe(before + 1);
  await a.getByRole('link', { name: 'Tous les jeux' }).first().click();
  await expect(a.getByRole('heading', { name: 'Mes badges' })).toBeVisible();
  await expect(a.locator('.badge-list li.is-earned')).toContainText('Première partie');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('pendu au clavier, mots mêlés, mots croisés et escape game s’affichent et répondent', async ({ browser }) => {
  const { ctx, page: a, errors } = await as(browser, ACCOUNTS.student);
  // Pendu : on tape des lettres jusqu'à la fin du mot ; le mot est révélé
  await a.goto('/jeux/solo/pendu');
  await a.getByRole('button', { name: 'Commencer' }).click();
  await expect(a.getByText('Mot 1 sur')).toBeVisible();
  for (const l of 'EAIRSNTOULCDMPGBVHFQYXJKZW') { if (await a.getByText(/Le mot était/).isVisible()) break; await a.keyboard.press(l); }
  await expect(a.getByText(/Le mot était/)).toBeVisible();
  await shot(a, 'jeux-pendu');
  // Mots mêlés : une grille de lettres cliquable et la liste des mots
  await a.goto('/jeux/solo/mots-meles');
  await a.getByRole('button', { name: 'Commencer' }).click();
  await expect(a.locator('.ws-cell').first()).toBeVisible();
  expect(await a.locator('.ws-cell').count()).toBeGreaterThanOrEqual(100);
  expect(await a.locator('.ws-words li').count()).toBeGreaterThanOrEqual(3);
  await a.locator('.ws-cell').nth(0).click(); await a.locator('.ws-cell').nth(1).click();   // deux cases alignées : message, pas de plantage
  await expect(a.getByRole('status').filter({ hasText: /./ }).first()).toBeVisible();
  await shot(a, 'jeux-mots-meles');
  // Mots croisés : la grille, les définitions, et la vérification qui colore les erreurs
  await a.goto('/jeux/solo/mots-croises');
  await a.getByRole('button', { name: 'Commencer' }).click();
  await expect(a.locator('.cw-cell input').first()).toBeVisible();
  await expect(a.getByText('Horizontalement')).toBeVisible();
  await a.locator('.cw-cell input').first().fill('Z');
  await a.getByRole('button', { name: 'Vérifier' }).click();
  await expect(a.locator('.cw-cell input.is-wrong')).toHaveCount(1);
  await shot(a, 'jeux-mots-croises');
  // Escape game : cinq cadenas, un mauvais code coûte du temps
  await a.goto('/jeux/solo/escape');
  await a.getByRole('button', { name: 'Commencer' }).click();
  await expect(a.getByText('Cadenas 1 sur 5')).toBeVisible();
  await expect(a.getByRole('timer')).toContainText(/(7:[0-5]\d|8:00)/);
  const choice = a.locator('.game-choice');
  if (await choice.count()) await choice.first().click(); else { await a.getByLabel('Code du cadenas').fill('zzz'); await a.getByRole('button', { name: 'Ouvrir', exact: true }).click(); }
  await expect(a.getByText(/Raté|Cadenas 2 sur 5/).first()).toBeVisible();
  await shot(a, 'jeux-escape');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('duel : deux étudiants, un code, mêmes questions en même temps, classement final et scores enregistrés', async ({ browser }) => {
  const A = await as(browser, ACCOUNTS.student, { width: 1100, height: 800 });
  const B = await as(browser, OTHER, { width: 390, height: 844 });
  const a = A.page, b = B.page;
  const before = db<{ n: number }>('SELECT COUNT(*) AS n FROM game_scores WHERE multiplayer = 1')[0].n;
  await a.goto('/jeux/live/duel'); await b.goto('/jeux/live/duel');
  await a.getByLabel('Matière').selectOption({ label: 'Réseaux (' + (await a.getByLabel('Matière').locator('option', { hasText: 'Réseaux' }).innerText()).match(/\((\d+)\)/)![1] + ')' });
  await a.getByLabel('Questions', { exact: true }).selectOption('5');
  await a.getByLabel('Secondes par question').selectOption('45');   // large marge : l'ordinateur d'intégration continue est plus lent
  await a.getByRole('button', { name: 'Créer le duel' }).click();
  await expect(a.getByText('En attente des joueurs')).toBeVisible({ timeout: 15_000 });
  const code = (await a.locator('.live-code').innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{5}$/);
  await expect(a.getByRole('button', { name: 'Il faut au moins deux joueurs' })).toBeDisabled();
  await b.getByLabel('Code de la partie').fill(code.toLowerCase());
  await b.getByRole('button', { name: 'Rejoindre' }).click();
  await expect(b.getByText('En attente des joueurs')).toBeVisible({ timeout: 15_000 });
  await expect(a.locator('.live-players li')).toHaveCount(2);
  await expect(b.getByRole('button', { name: 'Lancer la partie' })).toHaveCount(0);   // seul l'organisateur peut lancer
  await shot(a, 'duel-attente-ordinateur');
  await a.getByRole('button', { name: 'Lancer la partie' }).click();
  for (let i = 1; i <= 5; i++) {
    await expect(a.getByText(`Question ${i} sur 5`)).toBeVisible({ timeout: 20_000 });
    await expect(b.getByText(`Question ${i} sur 5`)).toBeVisible({ timeout: 20_000 });
    expect(await a.locator('.game-q').innerText()).toBe(await b.locator('.game-q').innerText());   // mêmes questions
    await a.locator('.game-choice').first().click();
    if (i === 2) await shot(a, 'duel-question-ordinateur');
    await expect(b.getByText(/Réponse envoyée|✓/).first()).toBeVisible({ timeout: 10_000 }).catch(() => {});
    await b.locator('.game-choice').nth(1).click();
    await expect(a.locator('.game-choice.is-right')).toHaveCount(1, { timeout: 15_000 });   // dévoilement quand tout le monde a répondu
    if (i === 2) await shot(b, 'duel-devoilement-telephone');
  }
  await expect(a.getByText('Partie terminée')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Partie terminée')).toBeVisible({ timeout: 20_000 });
  await expect(a.locator('.live-board[aria-label="Classement final"] li')).toHaveCount(2);
  await shot(b, 'duel-resultat-telephone');
  await expect.poll(() => db<{ n: number }>('SELECT COUNT(*) AS n FROM game_scores WHERE multiplayer = 1')[0].n).toBe(before + 2);
  const ranks = db<{ rank: number }>("SELECT rank FROM game_scores WHERE multiplayer = 1 AND game = 'duel' ORDER BY id DESC LIMIT 2").map((r) => r.rank).sort();
  expect(ranks[0]).toBe(1);
  expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

test('enseignant : ajoute une question, l’étudiant la voit dans les jeux, puis l’enseignant la retire', async ({ browser }) => {
  const T = await as(browser, ACCOUNTS.teacher, { width: 1100, height: 900 });
  const S = await as(browser, ACCOUNTS.student);
  const t = T.page;
  await t.goto('/jeux');
  await expect(t.getByRole('heading', { name: 'Ajouter du contenu aux jeux' })).toBeVisible();
  await S.page.goto('/jeux');
  await expect(S.page.getByRole('heading', { name: 'Mes badges' })).toBeVisible();
  await expect(S.page.getByRole('heading', { name: 'Ajouter du contenu aux jeux' })).toHaveCount(0);   // un étudiant ne voit pas le formulaire
  await t.getByLabel('Matière').fill('Statistiques e2e');
  await t.getByLabel('Question', { exact: true }).fill('Quelle est la moyenne de 2, 4 et 6 ?');
  await t.getByLabel(/Choix de réponse/).fill('3\n4\n5');
  await t.getByLabel('Numéro de la bonne réponse').fill('2');
  await t.getByRole('button', { name: 'Ajouter' }).click();
  await expect(t.getByText('Quelle est la moyenne de 2, 4 et 6 ?')).toBeVisible({ timeout: 10_000 });
  await shot(t, 'jeux-enseignant-ajout');
  const subjects = await (await S.page.request.get('/api/games/subjects?kinds=qcm')).json();
  expect(subjects.some((s: any) => s.subject === 'Statistiques e2e')).toBe(true);
  // refus côté serveur : un étudiant ne peut pas créer
  const denied = await S.page.request.post('/api/games/items', { data: { kind: 'vf', subject: 'X', level: 1, payload: { q: 'Test ?', answer: true } }, headers });
  expect(denied.status()).toBe(403);
  t.on('dialog', (d) => d.accept());
  await t.getByRole('button', { name: 'Retirer' }).first().click();
  await expect(t.getByText('Quelle est la moyenne de 2, 4 et 6 ?')).toHaveCount(0, { timeout: 10_000 });
  const after = await (await S.page.request.get('/api/games/subjects?kinds=qcm')).json();
  expect(after.some((s: any) => s.subject === 'Statistiques e2e')).toBe(false);
  expect(T.errors).toEqual([]);
  await T.ctx.close(); await S.ctx.close();
});

test('salon de quiz : l’organisateur peut choisir un nombre de joueurs illimité', async ({ browser }) => {
  const { ctx, page: a, errors } = await as(browser, ACCOUNTS.student, { width: 1100, height: 800 });
  await a.goto('/jeux/live/salon');
  await expect(a.getByLabel('Nombre de joueurs maximum')).toHaveValue('10');
  await a.getByLabel('Nombre de joueurs maximum').selectOption('illimite');
  await a.getByLabel('Questions', { exact: true }).selectOption('5');
  await a.getByRole('button', { name: 'Créer le salon' }).click();
  await expect(a.getByText('En attente des joueurs')).toBeVisible({ timeout: 15_000 });
  await expect(a.getByText(/1 joueur \(sans limite\)/)).toBeVisible();
  await shot(a, 'salon-illimite');
  await a.getByRole('button', { name: 'Quitter' }).click();
  expect(errors).toEqual([]);
  await ctx.close();
});
