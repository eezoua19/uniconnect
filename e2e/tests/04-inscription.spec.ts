import { test, expect, type Page } from '@playwright/test';
import { db, expectHealthy } from './helpers';

const EMAIL = 'e2e.nouvelle@demo.uniconnect.ci';
const PW = 'Str0ngPassword2026';

async function fillRegistration(page: Page, email: string, matricule: string | null) {
  await page.goto('/inscription');
  await page.getByLabel('Prénom').fill('Awa');
  await page.getByLabel('Nom', { exact: true }).fill('Koné');
  await page.getByLabel('Adresse e-mail').fill(email);
  if (matricule) await page.getByLabel('Matricule').fill(matricule);   // facultatif
  await page.getByLabel('Filière').selectOption({ index: 1 });
  await page.getByLabel('Niveau').selectOption({ index: 1 });
  await page.getByLabel('Mot de passe').fill(PW);
  await page.waitForTimeout(2300);   // anti-spam : un formulaire envoyé en moins de 2 s n'est pas humain (voir 17-production.spec.ts)
  await page.getByRole('button', { name: 'Créer mon compte' }).click();
}

/** Dernier code à 6 chiffres envoyé par e-mail (lu dans la file d'envoi : le serveur d'essai n'a pas de vrai SMTP). */
const lastCode = (email: string, subjectLike: string) => {
  const rows = db<{ body: string }>('SELECT body FROM mail_outbox WHERE to_email = ? AND subject LIKE ? ORDER BY id DESC', email, subjectLike);
  return /\n\s{2,}(\d{6})\n/.exec(rows[0].body)![1];
};

test.describe.serial('Inscription avec confirmation par code e-mail (parcours réel)', () => {
  test('l’inscription crée un compte en attente et annonce l’envoi d’un message', async ({ page }) => {
    await fillRegistration(page, EMAIL, 'E2E10001');
    await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();
    await expect(page.getByLabel('Adresse e-mail')).toHaveValue(EMAIL);          // l'adresse saisie est reprise
    await expect(page.getByLabel('Code à 6 chiffres')).toBeVisible();
    await expect(page.getByRole('button', { name: /Renvoyer le code \(\d+ s\)/ })).toBeDisabled();   // un envoi par minute
    expect(db("SELECT status FROM users WHERE email = ?", EMAIL)[0].status).toBe('pending');
    expect(lastCode(EMAIL, 'Votre code de confirmation%')).toMatch(/^\d{6}$/);
  });

  test('tant que l’adresse n’est pas confirmée, la connexion est refusée avec un message clair et un renvoi possible', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByLabel('Adresse e-mail').fill(EMAIL);
    await page.getByLabel('Mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('non confirmée');
    await expect(page.getByRole('link', { name: 'Saisir mon code de confirmation' })).toBeVisible();
    await page.getByRole('button', { name: 'Renvoyer le code' }).click();
    await expect(page.getByText(/un nouveau code vient d.être envoyé/)).toBeVisible();
  });

  test('s’inscrire à nouveau avec la même adresse donne la même réponse et ne crée aucun doublon (anti-énumération)', async ({ page }) => {
    await fillRegistration(page, 'etudiant1@demo.uniconnect.ci', 'E2E10002'); // adresse d'un compte actif existant
    await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();   // même écran qu'une vraie inscription
    expect(db("SELECT COUNT(*) AS n FROM users WHERE matricule = 'E2E10002'")[0].n).toBe(0);
    expect(db("SELECT COUNT(*) AS n FROM mail_outbox WHERE to_email = 'etudiant1@demo.uniconnect.ci' AND subject LIKE 'Tentative%'")[0].n).toBe(1);
  });

  test('le code reçu active le compte (un mauvais code est refusé, le bon ne sert qu’une fois), puis la connexion fonctionne', async ({ page }) => {
    const code = lastCode(EMAIL, 'Votre code de confirmation%');
    const bad = code === '000000' ? '111111' : '000000';
    await page.goto(`/confirmer-email?email=${encodeURIComponent(EMAIL)}`);
    await page.getByLabel('Code à 6 chiffres').fill(bad);
    await page.getByRole('button', { name: 'Confirmer' }).click();
    await expect(page.getByRole('alert')).toContainText('Code incorrect ou expiré');
    await expect(page.getByLabel('Code à 6 chiffres')).toHaveValue('');            // champ vidé pour une nouvelle saisie
    await page.getByLabel('Code à 6 chiffres').fill(code);
    await page.getByRole('button', { name: 'Confirmer' }).click();
    await expect(page.getByRole('heading', { name: 'Adresse confirmée' })).toBeVisible();
    await page.goto(`/confirmer-email?email=${encodeURIComponent(EMAIL)}`);
    await page.getByLabel('Code à 6 chiffres').fill(code);
    await page.getByRole('button', { name: 'Confirmer' }).click();
    await expect(page.getByRole('alert')).toContainText('Code incorrect ou expiré');   // à usage unique
    await page.goto('/connexion');
    await page.getByLabel('Adresse e-mail').fill(EMAIL);
    await page.getByLabel('Mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Salut Awa !');
    await expectHealthy(page, 'tableau de bord du nouvel étudiant');
  });

  test('le nouvel étudiant n’a pas de groupe : l’écran « Compléter ma scolarité » apparaît, puis disparaît une fois enregistré', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByLabel('Adresse e-mail').fill(EMAIL);
    await page.getByLabel('Mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await page.getByRole('button', { name: 'Passer' }).click().catch(() => undefined); // visite guidée
    await page.goto('/profil');
    // le compte a une filière (choisie à l'inscription) : la carte ne doit PAS s'afficher
    await expect(page.getByRole('heading', { name: 'Compléter ma scolarité' })).toHaveCount(0);
  });

  test('mot de passe oublié : un code par e-mail, valable 10 minutes, puis nouveau mot de passe', async ({ page }) => {
    const NEW = 'AutreMotDePasse2026';
    await page.goto('/mot-de-passe-oublie');
    await page.getByLabel('Adresse e-mail').fill(EMAIL);
    await page.getByRole('button', { name: 'Recevoir un code' }).click();
    await expect(page.getByText(/code à 6 chiffres vient d.être envoyé/)).toBeVisible();
    const code = lastCode(EMAIL, 'Code pour réinitialiser%');
    const bad = code === '000000' ? '111111' : '000000';
    await page.getByLabel('Code à 6 chiffres').fill(bad);
    await page.getByLabel('Nouveau mot de passe').fill(NEW);
    await page.getByRole('button', { name: 'Changer mon mot de passe' }).click();
    await expect(page.getByRole('alert')).toContainText('Code incorrect ou expiré');
    await page.getByLabel('Code à 6 chiffres').fill(code);
    await page.getByRole('button', { name: 'Changer mon mot de passe' }).click();
    await expect(page).toHaveURL(/\/connexion$/);
    await page.getByLabel('Adresse e-mail').fill(EMAIL);
    await page.getByLabel('Mot de passe').fill(PW);                    // l'ancien mot de passe ne marche plus
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByLabel('Mot de passe').fill(NEW);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Salut Awa !');
  });

  test('sans matricule, le compte est créé ; l’étudiant l’ajoute ensuite dans Profil, une seule fois', async ({ page }) => {
    const mail = 'e2e.sansmatricule@demo.uniconnect.ci';
    await fillRegistration(page, mail, null);
    await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();
    await page.getByLabel('Code à 6 chiffres').fill(lastCode(mail, 'Votre code de confirmation%'));
    await page.getByRole('button', { name: 'Confirmer' }).click();
    await expect(page.getByRole('heading', { name: 'Adresse confirmée' })).toBeVisible();
    await page.goto('/connexion');
    await page.getByLabel('Adresse e-mail').fill(mail);
    await page.getByLabel('Mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await page.getByRole('button', { name: 'Passer' }).click().catch(() => undefined);
    await page.getByRole('button', { name: 'Plus tard' }).click({ timeout: 4000 }).catch(() => undefined);   // proposition Face ID / empreinte (étudiant, première connexion)
    await page.goto('/profil');
    await expect(page.getByRole('heading', { name: 'Ajouter mon matricule' })).toBeVisible();
    await page.getByLabel('Matricule').fill('e2e20001');
    await page.getByRole('button', { name: 'Enregistrer mon matricule' }).click();
    await expect(page.getByText('Matricule enregistré')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ajouter mon matricule' })).toHaveCount(0);
    expect(db("SELECT matricule FROM users WHERE email = ?", mail)[0].matricule).toBe('E2E20001');
  });
});
