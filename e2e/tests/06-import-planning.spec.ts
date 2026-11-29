import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { ACCOUNTS, apiLogin, db } from './helpers';

test.describe.serial('Import CSV de l’emploi du temps (interface réelle)', () => {
  // On construit le fichier à partir des vraies données de démonstration, à des dates lointaines pour éviter tout conflit.
  const subj = db<any>("SELECT s.code, s.program_id, s.level_id FROM subjects s ORDER BY s.id LIMIT 1")[0];
  const group = db<any>('SELECT g.name FROM class_groups g WHERE g.program_id = ? AND g.level_id = ? ORDER BY g.id LIMIT 1', subj.program_id, subj.level_id)[0];
  const room = db<any>('SELECT code FROM rooms ORDER BY id LIMIT 1')[0];
  const HEAD = 'date;debut;fin;type;matiere;enseignant;salle;groupe';
  const good = (d: string, h = '08:00') => `${d};${h};${String(Number(h.slice(0, 2)) + 2).padStart(2, '0')}:00;CM;${subj.code};${ACCOUNTS.teacher};${room.code};${group.name}`;
  const csvOk = [HEAD, good('2031-03-10'), good('2031-03-10', '10:00'), good('2031-03-11')].join('\n');
  const csvBad = [HEAD, good('2031-03-10'), `2031-03-12;08:00;10:00;CM;MATIERE-INCONNUE;${ACCOUNTS.teacher};${room.code};${group.name}`].join('\n');
  const count = () => db<any>("SELECT COUNT(*) AS n FROM timetable_entries WHERE starts_at LIKE '2031-03-%'")[0].n as number;

  test('un fichier avec une erreur est refusé ligne par ligne, rien n’est enregistré', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/planning');
    await page.getByRole('button', { name: /Importer \(CSV\)/ }).click();
    const dialog = page.getByRole('dialog', { name: /Importer un emploi du temps/ });
    await dialog.locator('input[type=file]').setInputFiles({ name: 'planning.csv', mimeType: 'text/csv', buffer: Buffer.from(csvBad, 'utf8') });
    await expect(dialog.getByRole('button', { name: 'Importer', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Vérifier le fichier' }).click();
    await expect(dialog.getByRole('region', { name: 'Résultat de la vérification' })).toContainText('1 ligne(s) à corriger');
    await expect(dialog).toContainText('matière inconnue');
    await expect(dialog.getByRole('button', { name: /^Importer/ }).last()).toBeDisabled(); // importer impossible tant qu'il y a une erreur
    expect(count()).toBe(0);
  });

  test('le fichier corrigé est importé, le planning est mis à jour, et un réimport ne crée aucun doublon', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/planning');
    await page.getByRole('button', { name: /Importer \(CSV\)/ }).click();
    const dialog = page.getByRole('dialog', { name: /Importer un emploi du temps/ });
    await dialog.locator('input[type=file]').setInputFiles({ name: 'planning.csv', mimeType: 'text/csv', buffer: Buffer.from(csvOk, 'utf8') });
    await dialog.getByRole('button', { name: 'Vérifier le fichier' }).click();
    await expect(dialog.getByRole('region', { name: 'Résultat de la vérification' })).toContainText('Aucune erreur');
    await expect(dialog).toContainText('3 à créer');
    expect(count(), 'la vérification à blanc ne doit rien écrire').toBe(0);
    await dialog.getByRole('button', { name: 'Importer 3 créneaux' }).click();
    await expect(page.getByText('3 créneaux importés')).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(count()).toBe(3);
    // réimport du même fichier : « déjà présents », rien n'est ajouté
    await page.getByRole('button', { name: /Importer \(CSV\)/ }).click();
    await dialog.locator('input[type=file]').setInputFiles({ name: 'planning.csv', mimeType: 'text/csv', buffer: Buffer.from(csvOk, 'utf8') });
    await dialog.getByRole('button', { name: 'Vérifier le fichier' }).click();
    await expect(dialog).toContainText('3 déjà présent(s)');
    await dialog.getByRole('button', { name: /^Importer/ }).last().click();
    await expect(page.getByText('ces créneaux existent déjà')).toBeVisible();
    expect(count(), 'un réimport a créé des doublons').toBe(3);
  });

  test('un fichier Excel/Windows-1252 avec des accents est lu correctement', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/planning');
    await page.getByRole('button', { name: /Importer \(CSV\)/ }).click();
    const dialog = page.getByRole('dialog', { name: /Importer un emploi du temps/ });
    const withNote = `${HEAD};note\n${good('2031-03-15')};Prévoir la clé USB à l’entrée\n`; // « é » encodé en Windows-1252
    await dialog.locator('input[type=file]').setInputFiles({ name: 'excel.csv', mimeType: 'text/csv', buffer: Buffer.from(withNote.replace('’', "'"), 'latin1') });
    await dialog.getByRole('button', { name: 'Vérifier le fichier' }).click();
    await expect(dialog).toContainText('Aucune erreur');
    await dialog.getByRole('button', { name: /^Importer 1 créneau/ }).click();
    await expect(page.getByText('1 créneau importé')).toBeVisible();
    const note = db<any>("SELECT note FROM timetable_entries WHERE starts_at LIKE '2031-03-15%'")[0].note;
    expect(note).toBe("Prévoir la clé USB à l'entrée");
  });

  test('le modèle téléchargeable est un CSV valide avec les bonnes colonnes', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.admin);
    await page.goto('/planning');
    await page.getByRole('button', { name: /Importer \(CSV\)/ }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Télécharger un modèle' }).click()]);
    expect(download.suggestedFilename()).toBe('modele-emploi-du-temps.csv');
    const text = fs.readFileSync((await download.path())!, 'utf8');
    expect(text).toContain('date;debut;fin;type;matiere;enseignant;salle;groupe');
  });
});
