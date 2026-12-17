import { test, expect, type Page } from '@playwright/test';
import { BASE, db } from './helpers';

// Validation des formulaires : contrôles immédiats dans le navigateur (aucune requête inutile) ET contrôles du serveur, qui restent l'autorité.
test.use({ storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'uc-consent', value: JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() }) }] }] } });

const calls = (page: Page, fragment: string) => { const n = { count: 0 }; page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes(fragment)) n.count++; }); return n; };

test.describe('Côté navigateur', () => {
  test('inscription vide : chaque champ obligatoire est signalé, le focus va au premier, aucune requête n’est envoyée', async ({ page }) => {
    const sent = calls(page, '/api/auth/register');
    await page.goto('/inscription');
    await page.getByRole('button', { name: 'Créer mon compte' }).click();
    for (const msg of ['Saisissez votre prénom', 'Saisissez votre nom', 'Saisissez votre adresse e-mail', 'Choisissez votre filière', 'Choisissez votre niveau', 'au moins 10 caractères']) {
      await expect(page.getByText(new RegExp(msg)).first()).toBeVisible();
    }
    await expect(page.getByText(/Matricule invalide/)).toHaveCount(0);   // le matricule est facultatif : vide, il n'est pas signalé
    await expect(page.getByLabel('Prénom')).toBeFocused();
    await expect(page.getByLabel('Prénom')).toHaveAttribute('aria-invalid', 'true');
    expect(sent.count).toBe(0);
  });

  test('e-mail mal formé et mot de passe faible : messages précis, sans requête', async ({ page }) => {
    const sent = calls(page, '/api/auth/register');
    await page.goto('/inscription');
    await page.getByLabel('Prénom').fill('Awa'); await page.getByLabel('Nom', { exact: true }).fill('Koné');
    await page.getByLabel('Adresse e-mail').fill('pas-un-email'); await page.getByLabel('Matricule').fill('AB1');
    await page.getByLabel('Filière').selectOption({ index: 1 }); await page.getByLabel('Niveau').selectOption({ index: 1 });
    await page.getByLabel('Mot de passe').fill('court');
    await page.getByRole('button', { name: 'Créer mon compte' }).click();
    await expect(page.getByText('Adresse e-mail invalide')).toBeVisible();
    await expect(page.getByText('Matricule invalide')).toBeVisible();
    await expect(page.getByText(/au moins 10 caractères, des minuscules et des majuscules, au moins un chiffre/)).toBeVisible();
    expect(sent.count).toBe(0);
  });

  test('connexion : champs vides signalés sans requête ; e-mail mal formé refusé', async ({ page }) => {
    const sent = calls(page, '/api/auth/login');
    await page.goto('/connexion');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByText('Saisissez votre adresse e-mail')).toBeVisible();
    await expect(page.getByText('Saisissez votre mot de passe')).toBeVisible();
    await page.getByLabel('Adresse e-mail').fill('abc'); await page.getByLabel('Mot de passe').fill('x');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByText('Adresse e-mail invalide')).toBeVisible();
    expect(sent.count).toBe(0);
  });

  test('mot de passe oublié : adresse invalide signalée sans requête', async ({ page }) => {
    const sent = calls(page, '/api/auth/forgot');
    await page.goto('/mot-de-passe-oublie');
    await page.getByRole('button', { name: 'Recevoir un code' }).click();
    await expect(page.getByText('Saisissez votre adresse e-mail')).toBeVisible();
    await page.getByLabel('Adresse e-mail').fill('x@y');
    await page.getByRole('button', { name: 'Recevoir un code' }).click();
    await expect(page.getByText('Adresse e-mail invalide')).toBeVisible();
    expect(sent.count).toBe(0);
  });
});

test.describe('Côté serveur (le navigateur n’est pas une garantie)', () => {
  const body = { email: 'valide@demo.uniconnect.ci', password: 'Str0ngPassword2026', first_name: 'A', last_name: 'B', matricule: 'VAL00001', program_id: 1, level_id: 1, hp_check: '', _ts: Date.now() - 10_000 };
  const post = (request: any, data: object) => request.post('/api/auth/register', { data, headers: { origin: BASE } });

  test('le serveur refuse les mêmes erreurs, avec le champ concerné, même si le navigateur est contourné', async ({ request }) => {
    for (const [patch, field] of [[{ email: 'pas-un-email' }, 'email'], [{ password: 'court' }, 'password'], [{ matricule: 'a' }, 'matricule'], [{ first_name: '' }, 'first_name']] as const) {
      const r = await post(request, { ...body, ...patch });
      expect(r.status(), JSON.stringify(patch)).toBe(422);
      expect(Object.keys((await r.json()).error.details), JSON.stringify(patch)).toContain(field);
    }
  });
  test('un rôle ou un statut envoyé en plus est ignoré : l’inscription ne crée jamais qu’un étudiant', async ({ request }) => {
    const r = await post(request, { ...body, email: 'role.e2e@demo.uniconnect.ci', matricule: 'ROLE0001', roles: ['superadmin'], role: 'admin', status: 'active' });
    expect([201, 202]).toContain(r.status());
    const rows = db<{ code: string }>("SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id JOIN users u ON u.id = ur.user_id WHERE u.email = 'role.e2e@demo.uniconnect.ci'");
    expect(rows.map((x) => x.code)).toEqual(['student']);
  });
});
