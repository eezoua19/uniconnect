import { test, expect, type Browser, type Page } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, db, expectHealthy, trackErrors } from './helpers';

// Tournois entre filières : un enseignant crée le tournoi, deux étudiants de filières différentes jouent, les classements suivent.
const SIRT = 'etudiant13@demo.uniconnect.ci';
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
async function as(browser: Browser, email: string, size = { width: 1280, height: 800 }) {
  const phone = size.width < 700;
  const ctx = await browser.newContext({ baseURL: BASE, viewport: size, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2 });
  const page = await ctx.newPage(); const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  await apiLogin(page, email);
  return { ctx, page, errors };
}
/** Joue la manche ouverte ; `good` : nombre de bonnes réponses données (lues dans la base du serveur d'essai). */
async function playRound(p: Page, email: string, good: number, shots?: string) {
  for (let i = 1; i <= 5; i++) {
    await expect(p.getByText(`Question ${i} sur 5`)).toBeVisible();
    const row = db<{ questions: string }>("SELECT r.questions FROM tournament_runs r JOIN users u ON u.id = r.user_id WHERE u.email = ? AND r.phase != 'done'", email)[0];
    const answer = JSON.parse(row.questions)[i - 1].answer as number;
    if (i === 1 && shots) await shot(p, `${shots}-question`);
    await p.locator('.game-choice').nth(i <= good ? answer : answer === 0 ? 1 : 0).click();
    await expect(p.locator('.game-choice.is-right')).toHaveCount(1);
    await expect(p.getByText(i <= good ? /Bonne réponse/ : /Mauvaise réponse/)).toBeVisible();
    if (i === 1 && shots) await shot(p, `${shots}-reponse`);
    await p.getByRole('button', { name: i === 5 ? 'Terminer la manche' : 'Question suivante' }).click();
  }
  await expect(p.getByRole('heading', { name: 'Manche terminée' })).toBeVisible();
  await p.getByRole('button', { name: 'Voir le classement' }).click();
}

test('tournoi complet : création, manches jouées sur téléphone et ordinateur, classements par filière, promo et joueur', async ({ browser }) => {
  const T = await as(browser, ACCOUNTS.teacher);
  await T.page.goto('/jeux/tournois');
  await T.page.getByRole('button', { name: 'Créer un tournoi' }).click();
  const dialog = T.page.getByRole('dialog');
  await dialog.getByLabel('Nom du tournoi').fill('Coupe des filières');
  await dialog.getByLabel('Questions par manche').selectOption('5');
  await dialog.getByLabel('Secondes par question').selectOption('45');
  await dialog.getByLabel('Manches par joueur').selectOption('2');
  await shot(T.page, 'tournoi-creation');
  await dialog.getByRole('button', { name: 'Créer le tournoi' }).click();
  await expect(T.page.getByRole('heading', { name: 'Coupe des filières', level: 1 })).toBeVisible();
  await expect(T.page.getByText('Seuls les étudiants rattachés')).toBeVisible();
  await expect(T.page.getByRole('button', { name: 'Annuler le tournoi' })).toBeVisible();
  const url = new URL(T.page.url()).pathname;

  const A = await as(browser, ACCOUNTS.student, { width: 390, height: 844 });
  await A.page.goto('/jeux');
  await A.page.getByRole('link', { name: /Coupe des filières/ }).click();
  await expect(A.page.getByRole('button', { name: 'Annuler le tournoi' })).toHaveCount(0);
  await A.page.getByRole('button', { name: 'Jouer la manche 1 sur 2' }).click();
  await expect(A.page.getByText('Question 1 sur 5')).toBeVisible();
  await A.page.reload();                                                        // une page rechargée reprend la même manche
  await A.page.getByRole('button', { name: 'Reprendre la manche 1' }).click();
  await playRound(A.page, ACCOUNTS.student, 4, 'tournoi-telephone');
  await expect(A.page.getByRole('button', { name: 'Jouer la manche 2 sur 2' })).toBeVisible();

  const B = await as(browser, SIRT);
  await B.page.goto(url);
  await B.page.getByRole('button', { name: 'Jouer la manche 1 sur 2' }).click();
  await playRound(B.page, SIRT, 2);
  const teams = B.page.locator('.live-board li');
  await expect(teams).toHaveCount(2);
  await expect(teams.nth(1)).toContainText('mon équipe');
  await shot(B.page, 'tournoi-filieres');
  await B.page.getByRole('tab', { name: 'Promos' }).click();
  await expect(teams.nth(1)).toContainText('L3');
  await B.page.getByRole('tab', { name: 'Joueurs' }).click();
  await expect(teams.nth(1)).toHaveClass(/is-me/);
  await expectHealthy(B.page, 'tournoi');

  await A.page.goto('/jeux');
  await A.page.getByRole('tab', { name: 'Promos' }).click();
  await expectHealthy(A.page, 'jeux');
  await shot(A.page, 'jeux-accueil-tournoi');

  T.page.on('dialog', (d) => void d.accept());
  await T.page.reload();
  await T.page.getByRole('button', { name: 'Annuler le tournoi' }).click();
  await expect(T.page.getByText('Aucun tournoi pour l’instant')).toBeVisible();
  expect([...T.errors, ...A.errors, ...B.errors]).toEqual([]);
  await Promise.all([T.ctx.close(), A.ctx.close(), B.ctx.close()]);
});
