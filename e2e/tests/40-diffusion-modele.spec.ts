import { test, expect, type Browser } from '@playwright/test';
import { ACCOUNTS, BASE, apiLogin, trackErrors } from './helpers';

/** Diffusion de l'administration : modèle « Bonne rentrée », programmation, modification avant l'envoi, envoi immédiat, rapport, duplication. */
test.use({ viewport: { width: 1280, height: 900 } });
async function as(browser: Browser, email: string) {
  const ctx = await browser.newContext({ baseURL: BASE }); const page = await ctx.newPage(); await apiLogin(page, email); return { ctx, page };
}

test('bonne rentrée : modèle, programmée, modifiée avant l’envoi, envoyée tout de suite, visible par l’étudiant, rapport et duplication', async ({ browser }) => {
  const staff = await as(browser, ACCOUNTS.communication);
  const errors = trackErrors(staff.page);
  const p = staff.page;
  await p.goto('/campus');
  await p.getByRole('button', { name: 'Publier', exact: true }).click();
  const dlg = p.getByRole('dialog', { name: /Nouvelle publication/ });
  await dlg.getByLabel('Partir d’un modèle').selectOption({ label: 'Bonne rentrée' });
  await expect(dlg.getByLabel('Titre')).toHaveValue('Bonne rentrée à toutes et à tous !');
  const title = `Bonne rentrée ${Math.random().toString(36).slice(2, 6)}`;
  await dlg.getByLabel('Titre').fill(title);
  const when = new Date(Date.now() + 6 * 3600_000); when.setMinutes(0, 0, 0);
  const local = new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await dlg.getByLabel('Publication programmée').fill(local);
  await expect(dlg.getByRole('status')).toContainText(/étudiant/);
  await dlg.getByRole('button', { name: 'Programmer' }).click();
  await expect(p.getByText('Publication programmée')).toBeVisible();

  // ouvrir la publication programmée : le rapport annonce l'envoi à venir, rien n'est parti
  await p.getByRole('tab', { name: 'Programmées' }).click();
  await p.getByText(title).first().click();
  const report = p.getByRole('region', { name: 'Rapport de diffusion' });
  await expect(report).toContainText('Programmée le');
  await expect(report).toContainText('Vous pouvez encore la modifier');

  // modification avant l'envoi
  await p.getByRole('button', { name: 'Modifier', exact: true }).click();
  const edit = p.getByRole('dialog', { name: 'Modifier la publication' });
  await expect(edit.getByLabel('Titre')).toHaveValue(title);
  await edit.getByLabel('Titre').fill(`${title} (modifiée)`);
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(p.getByRole('heading', { name: `${title} (modifiée)` })).toBeVisible();

  // envoi immédiat : on vide la date
  await p.getByRole('button', { name: 'Modifier', exact: true }).click();
  const edit2 = p.getByRole('dialog', { name: 'Modifier la publication' });
  await edit2.getByLabel('Publication programmée').fill('');
  await edit2.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(p.getByRole('region', { name: 'Rapport de diffusion' })).toContainText('Envoyée');

  // l'étudiant la voit
  const stu = await as(browser, ACCOUNTS.student);
  await stu.page.goto('/campus');
  await expect(stu.page.getByText(`${title} (modifiée)`).first()).toBeVisible();
  await stu.page.getByText(`${title} (modifiée)`).first().click();
  await expect(stu.page.getByRole('heading', { name: `${title} (modifiée)` })).toBeVisible();
  await expect(stu.page.getByRole('region', { name: 'Rapport de diffusion' })).toHaveCount(0);   // réservé aux publieurs
  await stu.page.getByRole('button', { name: 'Modifier', exact: true }).count().then((n) => expect(n).toBe(0));

  // le rapport voit l'ouverture, puis duplication
  await p.reload();
  await expect(p.getByRole('region', { name: 'Rapport de diffusion' })).toContainText('ouverture');
  await p.getByRole('button', { name: 'Dupliquer' }).click();
  const copy = p.getByRole('dialog', { name: 'Dupliquer la publication' });
  await expect(copy.getByLabel('Titre')).toHaveValue(`${title} (modifiée)`);
  await copy.getByRole('button', { name: 'Publier', exact: true }).click();
  await expect(p.getByText(/Publié — les destinataires sont notifiés/)).toBeVisible();
  expect(errors.filter((e) => !/favicon/i.test(e))).toEqual([]);
  await staff.ctx.close(); await stu.ctx.close();
});
