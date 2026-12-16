import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, expectHealthy, trackErrors } from './helpers';

// Parcours strict de TOUTES les pages de chaque rôle : chargement direct (comme un rechargement du navigateur) puis navigation interne.
const COMMON = ['/', '/learn', '/learn/devoirs', '/trouve', '/campus', '/chat', '/planning', '/groupes', '/assistant', '/carte', '/carte-etudiant', '/presence', '/progression', '/evenements', '/opportunites', '/support', '/support/nouveau', '/profil', '/hors-ligne', '/communaute', '/communaute/fil', '/communaute/clubs', '/communaute/entraide'];
const BY_ROLE: Record<keyof typeof ACCOUNTS, string[]> = {
  student: COMMON,
  teacher: ['/', '/learn', '/planning', '/presence/enseignant', '/groupes', '/assistant', '/campus', '/support', '/profil'],
  secretary: ['/', '/planning', '/campus', '/carte', '/assistant', '/profil'],
  communication: ['/', '/campus', '/evenements', '/communaute/fil', '/assistant', '/profil'],
  officer: ['/', '/admin/gestion', '/support', '/campus', '/evenements', '/planning', '/assistant', '/profil'],
  admin: ['/', '/admin', '/admin/gestion', '/campus', '/opportunites', '/evenements', '/planning', '/assistant', '/profil'],
  superadmin: ['/', '/super', '/admin', '/carte', '/assistant', '/profil'],
};

for (const [role, routes] of Object.entries(BY_ROLE)) {
  test(`${role} : ${routes.length} pages se chargent sans erreur ni écran d'erreur`, async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS[role as keyof typeof ACCOUNTS]);
    for (const route of routes) {
      await page.goto(route);
      await expectHealthy(page, `${role} ${route}`);
    }
    expect(errors, `erreurs JavaScript : ${errors.join(' | ')}`).toEqual([]);
  });
}

test('navigation interne répétée entre les pages (le plantage du démontage ne revient pas)', async ({ page }) => {
  const errors = trackErrors(page);
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/');
  const nav = page.getByRole('navigation').first();
  for (let tour = 0; tour < 2; tour++) {
    for (const name of ['Emploi du temps', 'Messagerie', 'Campus', 'Ma progression', 'Cours et devoirs', 'Tableau de bord']) {
      await nav.getByRole('link', { name: new RegExp(`^${name}`) }).click(); // le badge de messages non lus s'ajoute au nom
      await expectHealthy(page, `navigation vers « ${name} »`);
    }
  }
  await page.goto('/assistant');
  for (const name of ['Emploi du temps', 'Messagerie']) {
    await nav.getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await expectHealthy(page, `depuis l'assistant vers « ${name} »`);
    await page.goBack();
    await expectHealthy(page, 'retour vers l\'assistant');
  }
  expect(errors, `erreurs JavaScript : ${errors.join(' | ')}`).toEqual([]);
});

test('une adresse inconnue affiche « Page introuvable » sans planter', async ({ page }) => {
  await apiLogin(page, ACCOUNTS.student);
  await page.goto('/cette-page-n-existe-pas');
  await expect(page.locator('main')).toContainText('Page introuvable');
});
