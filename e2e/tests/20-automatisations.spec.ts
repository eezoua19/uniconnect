import { test, expect, request as pwRequest } from '@playwright/test';
import { ACCOUNTS, BASE, PASSWORD, apiLogin, db } from './helpers';

async function api(email: string) {
  const ctx = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE } });
  const r = await ctx.post('/api/auth/login', { data: { email, password: PASSWORD } });
  expect(r.status(), email).toBe(200);
  return ctx;
}

test.describe.serial('Automatisations et notifications intelligentes (parcours réel)', () => {
  test('un étudiant n’a ni le menu ni l’accès à la page, et le serveur refuse', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/admin/automatisations');
    await expect(page.getByText('Accès non autorisé')).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Automatisations' })).toHaveCount(0);
    expect((await page.request.get('/api/automation/rules')).status()).toBe(403);
  });

  test('l’administrateur crée une règle depuis l’interface, la teste à blanc, puis elle se déclenche vraiment', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/admin/automatisations');
    await expect(page.getByRole('heading', { level: 1, name: 'Automatisations' })).toBeVisible();
    await page.getByRole('button', { name: 'Nouvelle règle' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Nom de la règle').fill('Objet récupéré e2e');
    await dlg.getByLabel('Quand…').selectOption('lost.status_changed');
    await dlg.getByLabel('Condition (facultative)').selectOption('status');
    await dlg.getByLabel('Valeur').fill('recovered');
    await dlg.getByLabel('Catégorie de notification').selectOption('lost');
    await dlg.getByLabel('Titre de la notification').fill('Bonne nouvelle e2e : {title}');
    await dlg.getByLabel('Lien (facultatif, interne)').fill('/trouve/{itemId}');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    const card = page.locator('.card', { hasText: 'Objet récupéré e2e' });
    await expect(card).toContainText('Active');
    await expect(card).toContainText('la personne concernée');

    // Essai à blanc : rien n'est envoyé
    const before = db<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Bonne nouvelle e2e%'")[0].n;
    await card.getByRole('button', { name: 'Tester' }).click();
    const t = page.getByRole('dialog');
    await t.getByLabel('Statut').fill('recovered'); await t.getByLabel('Déclarant').fill('2'); await t.getByLabel('Objet', { exact: true }).fill('Clé');
    await t.getByRole('button', { name: 'Lancer l’essai' }).click();
    await expect(t.getByText('La règle se déclencherait.')).toBeVisible();
    await expect(t.getByText('Bonne nouvelle e2e : Clé')).toBeVisible();
    expect(db<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE 'Bonne nouvelle e2e%'")[0].n).toBe(before);
    await t.getByRole('button', { name: 'Fermer' }).first().click();

    // Déclenchement réel : un étudiant déclare un objet, la scolarité le marque « récupéré »
    const stu = await api(ACCOUNTS.student); const off = await api(ACCOUNTS.admin);   // l'administration (modération) peut changer le statut d'une déclaration
    const item = await (await stu.post('/api/lost', { data: { kind: 'lost', title: 'Gourde isotherme e2e', description: 'Gourde grise perdue en salle', category: 'Autre', location: 'Salle 12', occurred_on: new Date().toISOString() } })).json();
    const st = await off.patch(`/api/lost/${item.id}/status`, { data: { status: 'recovered', note: 'Remise à son propriétaire' } });
    expect(st.status(), await st.text()).toBe(200);
    await expect.poll(() => db<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Bonne nouvelle e2e : Gourde isotherme e2e'")[0].n).toBe(1);
    await stu.dispose(); await off.dispose();

    // Historique visible
    await page.reload();
    await page.getByRole('tab', { name: 'Historique' }).click();
    await expect(page.getByRole('row', { name: /Objet récupéré e2e.*Faite/ })).toBeVisible();
  });

  test('l’étudiant voit la notification dans la cloche et le lien ouvre l’objet', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    await page.getByRole('button', { name: /^Notifications/ }).first().click();
    const item = page.getByText('Bonne nouvelle e2e : Gourde isotherme e2e');
    await expect(item).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(/\/trouve\/\d+/);
  });

  test('désactiver puis supprimer une règle depuis l’interface', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/admin/automatisations');
    const card = page.locator('.card', { hasText: 'Objet récupéré e2e' });
    await card.getByRole('button', { name: 'Désactiver' }).click();
    await expect(card).toContainText('Désactivée');
    page.once('dialog', (d) => d.accept());
    await card.getByRole('button', { name: 'Supprimer' }).click();
    await expect(page.locator('.card', { hasText: 'Objet récupéré e2e' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Automatismes intégrés' }).click();
    await expect(page.getByText('Cherche une correspondance')).toBeVisible();
  });

  test('préférences : colonnes push et e-mail groupé, plage de silence enregistrée et rechargée', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/profil');
    await page.getByRole('tab', { name: 'Notifications' }).click();
    await expect(page.getByRole('columnheader', { name: 'E-mail groupé (1 par jour)' })).toBeVisible();
    await page.getByLabel('Pas de notification de').fill('22:00');
    await page.getByLabel('jusqu’à').fill('07:00');
    await page.getByLabel('Annonces officielles : par e-mail').check();
    await page.getByLabel('Annonces officielles : e-mail groupé').check();
    await page.getByRole('button', { name: 'Enregistrer' }).last().click();
    await expect(page.getByText('Préférences enregistrées')).toBeVisible();
    await page.reload();
    await page.getByRole('tab', { name: 'Notifications' }).click();
    await expect(page.getByLabel('Pas de notification de')).toHaveValue('22:00');
    await expect(page.getByLabel('Annonces officielles : e-mail groupé')).toBeChecked();
    // la sécurité ne peut pas être coupée
    await expect(page.getByLabel('Sécurité du compte : dans l’application')).toBeDisabled();
  });
});
