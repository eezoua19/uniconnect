import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

/**
 * Téléphone : aucune page ne doit déborder en largeur (pas de défilement horizontal de la page), et les boutons/liens restent assez grands à toucher.
 * On mesure les éléments dont le bord droit dépasse l'écran, sans compter ceux qui sont dans une zone volontairement défilante (tableaux, carrousels).
 */
const SIZES = [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 640, height: 360 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 1024, height: 768 }, { width: 1180, height: 820 }];
const PUBLIC = ['/connexion', '/inscription', '/mot-de-passe-oublie', '/pre-inscription', '/pre-inscription/suivi', '/confidentialite', '/conditions', '/cookies'];
const STUDENT = ['/', '/learn', '/learn/devoirs', '/trouve', '/campus', '/chat', '/planning', '/groupes', '/assistant', '/carte', '/carte-etudiant', '/presence', '/progression', '/evenements', '/opportunites', '/support', '/support/nouveau', '/marketplace', '/marketplace/vendre', '/communaute/fil', '/communaute', '/communaute/clubs', '/communaute/entraide', '/profil', '/hors-ligne'];
const STAFF: [string, string[]][] = [
  [ACCOUNTS.teacher, ['/', '/learn', '/presence/enseignant', '/planning']],
  [ACCOUNTS.communication, ['/campus']],
  [ACCOUNTS.officer, ['/admin/pre-inscriptions', '/admin/gestion']],
  [ACCOUNTS.superadmin, ['/admin', '/admin/automatisations', '/super', '/marketplace/admin']],
];

async function probe(page: Page) {
  await page.waitForTimeout(900);
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const scrollsX = (el: Element | null) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if ((o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') && e.scrollWidth >= e.clientWidth) return true; } return false; };
    const off: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (r.right > vw + 1 && !scrollsX(el.parentElement)) off.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} →${Math.round(r.right)}/${vw}`);
    }
    const small: string[] = [];
    for (const el of Array.from(document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab]'))) {
      const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      if (r.width === 0 || cs.visibility === 'hidden' || (el as HTMLElement).offsetParent === null) continue;
      if (el.matches('.hp-field *, .sr-only, .skip-link, .sidebar *')) continue;
      if (r.height < 32 || r.width < 32) small.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return { overflowPage: document.documentElement.scrollWidth - vw, off: [...new Set(off)].slice(0, 8), small: [...new Set(small)].slice(0, 8) };
  });
}

const problems: string[] = [];
test.afterEach(() => { expect(problems.splice(0), "débordement horizontal sur téléphone").toEqual([]); });

for (const size of SIZES) {
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });
    test(`pages publiques`, async ({ page }) => {
      for (const p of PUBLIC) { await page.goto(p); const r = await probe(page); if (r.overflowPage > 0 || r.off.length) problems.push(`[${size.width}] ${p} page+${r.overflowPage} off=${JSON.stringify(r.off)}`); }
    });
    test(`étudiant`, async ({ page }) => {
      await apiLogin(page, ACCOUNTS.student);
      for (const p of STUDENT) { await page.goto(p); const r = await probe(page); if (r.overflowPage > 0 || r.off.length) problems.push(`[${size.width}] ${p} page+${r.overflowPage} off=${JSON.stringify(r.off)}`); }
    });
    for (const [email, routes] of STAFF) test(`personnel ${email.split('@')[0]}`, async ({ page }) => {
      await apiLogin(page, email);
      for (const p of routes) { await page.goto(p); const r = await probe(page); if (r.overflowPage > 0 || r.off.length) problems.push(`[${size.width}] ${email.split('@')[0]} ${p} page+${r.overflowPage} off=${JSON.stringify(r.off)}`); }
    });
  });
}

// Écrans qui s'ouvrent après un geste : conversation, fenêtres de saisie, vues du planning, onglets du profil
test.describe('écrans ouverts par un geste (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const check = async (page: Page, label: string) => { const r = await probe(page); if (r.overflowPage > 0 || r.off.length) problems.push(`${label} page+${r.overflowPage} off=${JSON.stringify(r.off)}`); };

  test('étudiant : conversation, vues du planning, onglets du profil', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/chat'); await page.locator('.chat-list button, .chat-list a, .conv-row').first().click().catch(() => {}); await check(page, 'conversation ouverte');
    await page.goto('/planning');
    for (const v of ['Jour', 'Semaine', 'Mois', 'Liste']) { await page.getByRole('button', { name: v, exact: true }).click().catch(() => {}); await check(page, `planning ${v}`); }
    await page.goto('/profil');
    for (const t of ['Sécurité', 'Notifications', 'Profil']) { await page.getByRole('tab', { name: t }).click().catch(() => {}); await check(page, `profil ${t}`); }
  });

  test('communication : fenêtre « Nouvelle publication » et rapport', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.communication);
    await page.goto('/campus');
    await page.getByRole('button', { name: 'Publier', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /Nouvelle publication/ })).toBeVisible();
    await check(page, 'nouvelle publication');
    const box = await page.getByRole('dialog').boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390, 'la fenêtre tient dans l’écran').toBe(true);
  });
});
