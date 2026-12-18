import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ACCOUNTS, PASSWORD, apiLogin, db, trackErrors } from './helpers';

// Face ID / empreinte : un VRAI échange WebAuthn entre l'application et un authentificateur de plateforme virtuel de Chrome
// (celui d'un téléphone ou d'un PC est remplacé par ce composant de test ; signature, défi et vérification serveur sont réels).
const STUDENT = 'etudiant4@demo.uniconnect.ci';

test('étudiant : activer Face ID / empreinte, puis se connecter sans mot de passe', async ({ page, context }) => {
  const errors = trackErrors(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  await apiLogin(page, STUDENT);
  await page.goto('/profil');
  await page.getByRole('tab', { name: 'Sécurité' }).click();
  const card = page.locator('#biometrie');
  await expect(card).toContainText('Connexion par Face ID ou empreinte');
  await card.getByRole('button', { name: /Activer sur cet appareil/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Confirmer votre identité' });
  await dlg.getByLabel('Mot de passe').fill(PASSWORD);
  await dlg.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByText('Face ID / empreinte activé sur cet appareil')).toBeVisible();
  await expect(card.locator('.list-row')).toHaveCount(1);
  const keys = db('SELECT p.id, length(p.public_key) AS n FROM passkeys p JOIN users u ON u.id = p.user_id WHERE u.email = ?', STUDENT);
  expect(keys).toHaveLength(1);
  expect(keys[0].n).toBeGreaterThan(30);

  // Déconnexion complète, puis connexion par l'appareil, sans saisir ni e-mail ni mot de passe
  await context.clearCookies();
  await page.evaluate(() => localStorage.removeItem('uc-passkey-device'));   // ici on teste le bouton manuel ; le lancement automatique a son propre test
  await page.goto('/connexion');
  const bio = page.getByRole('button', { name: 'Se connecter avec Face ID ou empreinte' });
  await expect(bio).toBeVisible();
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await bio.click();
  await expect(page).not.toHaveURL(/connexion/);
  const me = await (await page.request.get('/api/auth/me')).json();
  expect(me.user.email).toBe(STUDENT);
  const h = db("SELECT reason, success FROM login_history WHERE reason = 'passkey_ok'");
  expect(h.length).toBeGreaterThanOrEqual(1);

  // Retirer l'appareil : la connexion biométrique ne fonctionne plus
  await page.goto('/profil');
  await page.getByRole('tab', { name: 'Sécurité' }).click();
  page.once('dialog', (d) => d.accept());
  await page.locator('#biometrie').getByRole('button', { name: /^Retirer/ }).click();
  // une connexion par l'appareil ne vaut pas confirmation du mot de passe : l'opération sensible le redemande
  const again = page.getByRole('dialog', { name: 'Confirmer votre identité' });
  await again.getByLabel('Mot de passe').fill(PASSWORD);
  await again.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByText('Appareil retiré')).toBeVisible();
  expect(db('SELECT id FROM passkeys')).toHaveLength(0);
  await context.clearCookies();
  await page.goto('/connexion');
  await page.getByRole('button', { name: 'Se connecter avec Face ID ou empreinte' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/connexion/);
  expect(errors).toEqual([]);
});

test('un enseignant ne voit pas l’option Face ID / empreinte dans sa sécurité', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.teacher);
  await page.goto('/profil');
  await page.getByRole('tab', { name: 'Sécurité' }).click();
  await expect(page.getByText('Double authentification')).toBeVisible();
  await expect(page.locator('#biometrie')).toHaveCount(0);
});

test('juste après la connexion d’un étudiant, l’appareil propose d’activer Face ID / empreinte', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const email = 'etudiant5@demo.uniconnect.ci';
  await page.goto('/connexion');
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  const offer = page.getByRole('dialog', { name: 'Se reconnecter plus facilement ?' });
  await expect(offer).toBeVisible({ timeout: 15_000 });
  await offer.getByRole('button', { name: /Activer Face ID/ }).click();
  const pw = page.getByRole('dialog', { name: 'Confirmer votre identité' });
  await pw.getByLabel('Mot de passe').fill(PASSWORD);
  await pw.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByText('reconnectez-vous d’un geste')).toBeVisible();
  expect(db('SELECT p.id FROM passkeys p JOIN users u ON u.id = p.user_id WHERE u.email = ?', email)).toHaveLength(1);
  // « Plus tard » ne le redemande pas : après déconnexion et reconnexion biométrique, aucune proposition
  await context.clearCookies();
  await page.goto('/connexion');
  await expect(page).not.toHaveURL(/connexion/, { timeout: 15_000 });   // Face ID se lance seul
  await expect(page.getByRole('dialog', { name: 'Se reconnecter plus facilement ?' })).toHaveCount(0);
});

test('reconnexion automatique par Face ID / empreinte, et repli sur e-mail + mot de passe si elle échoue', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const email = 'etudiant6@demo.uniconnect.ci';
  await page.goto('/connexion');
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  const offer = page.getByRole('dialog', { name: 'Se reconnecter plus facilement ?' });
  await offer.getByRole('button', { name: /Activer Face ID/ }).click();
  const pw = page.getByRole('dialog', { name: 'Confirmer votre identité' });
  await pw.getByLabel('Mot de passe').fill(PASSWORD);
  await pw.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByText('reconnectez-vous d’un geste')).toBeVisible();

  // déconnexion : la page de connexion lance Face ID toute seule
  await context.clearCookies();
  await page.goto('/connexion');
  await expect(page).not.toHaveURL(/connexion/, { timeout: 15_000 });

  // la biométrie échoue (l'appareil refuse) : le formulaire reste utilisable avec les identifiants
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await context.clearCookies();
  await page.goto('/connexion');
  await expect(page.getByRole('alert')).toContainText('Face ID ou empreinte n’a pas fonctionné', { timeout: 15_000 });
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page).not.toHaveURL(/connexion/);
});
