import { test, expect } from '@playwright/test';
import { ACCOUNTS, PASSWORD, apiLogin, db } from './helpers';

test('l’administrateur rattache un étudiant à un autre groupe par CSV : vérification, mot de passe demandé, écriture, trace', async ({ page }) => {
  // Données réelles de démonstration : un étudiant et un autre groupe de sa filière/niveau si possible, sinon un autre niveau.
  const stu = db<any>("SELECT u.id, u.matricule, u.program_id, u.level_id, u.group_id FROM users u WHERE u.email = ?", ACCOUNTS.student)[0];
  const target = db<any>(`SELECT g.name AS gname, p.code AS pcode, l.code AS lcode, g.id FROM class_groups g JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id
                          WHERE g.id != ? ORDER BY (g.program_id = ?) DESC, g.id LIMIT 1`, stu.group_id, stu.program_id)[0];
  const csv = `matricule;filiere;niveau;groupe\n${stu.matricule};${target.pcode};${target.lcode};${target.gname}\nZZ-INCONNU;${target.pcode};${target.lcode};\n`;

  await apiLogin(page, ACCOUNTS.admin);
  await page.goto('/admin');
  await page.getByText('Utilisateurs', { exact: true }).first().click();
  await page.getByRole('button', { name: /Importer les inscriptions/ }).click();
  const dialog = page.getByRole('dialog', { name: /Importer les inscriptions/ });
  await dialog.locator('input[type=file]').setInputFiles({ name: 'inscriptions.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await dialog.getByRole('button', { name: 'Vérifier le fichier' }).click();
  // une ligne fausse (matricule inconnu) : écriture impossible, l'erreur est expliquée
  await expect(dialog).toContainText('1 ligne(s) à corriger');
  await expect(dialog).toContainText('aucun compte');
  await expect(dialog.getByRole('button', { name: /^Rattacher/ })).toBeDisabled();
  // fichier corrigé (sans la ligne fausse)
  const fixed = `matricule;filiere;niveau;groupe\n${stu.matricule};${target.pcode};${target.lcode};${target.gname}\n`;
  await dialog.locator('input[type=file]').setInputFiles({ name: 'inscriptions.csv', mimeType: 'text/csv', buffer: Buffer.from(fixed, 'utf8') });
  await dialog.getByRole('button', { name: 'Vérifier le fichier' }).click();
  await expect(dialog).toContainText('Aucune erreur');
  await expect(dialog).toContainText('1 à modifier');
  expect(db<any>('SELECT group_id FROM users WHERE id = ?', stu.id)[0].group_id, 'la vérification à blanc a modifié le compte').toBe(stu.group_id);
  await dialog.getByRole('button', { name: 'Rattacher 1 étudiant' }).click();
  // l'écriture en masse demande le mot de passe
  const reauth = page.getByRole('dialog', { name: 'Confirmer votre identité' });
  await expect(reauth).toBeVisible();
  await reauth.getByLabel('Mot de passe').fill(PASSWORD);
  await reauth.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByText('1 étudiant rattaché')).toBeVisible();
  expect(db<any>('SELECT group_id FROM users WHERE id = ?', stu.id)[0].group_id).toBe(target.id);
  const audit = db<any>("SELECT severity, details FROM audit_logs WHERE action = 'admin.roster_imported' ORDER BY id DESC LIMIT 1")[0];
  expect(audit.severity).toBe('warning');
  expect(JSON.parse(audit.details).rows).toBe(1);
  // on remet le compte de démonstration dans son état d'origine pour ne pas perturber les autres tests
  await page.request.post('/api/admin/users/import-roster', { data: { csv: `matricule;filiere;niveau;groupe\n${stu.matricule};${db<any>('SELECT code FROM programs WHERE id = ?', stu.program_id)[0].code};${db<any>('SELECT code FROM levels WHERE id = ?', stu.level_id)[0].code};${db<any>('SELECT name FROM class_groups WHERE id = ?', stu.group_id)[0].name}`, dry_run: false }, headers: { origin: 'http://localhost:4101' } });
  expect(db<any>('SELECT group_id FROM users WHERE id = ?', stu.id)[0].group_id).toBe(stu.group_id);
});
