// TEMPORAIRE : diagnostic du plantage Firefox/WebKit sur le tableau de bord étudiant (ne fait jamais échouer la suite).
import { test } from '@playwright/test';
import { ACCOUNTS, apiLogin } from './helpers';

const VARIANTS: Record<string, string | null> = {
  base: null,
  'sans-mascotte': '.mascot{display:none!important}',
  'sans-anim-semaine': '.week-bar{animation:none!important}',
  'sans-curseur-svg': 'html.cursor-fx,html.cursor-fx *{cursor:auto!important}',
  'sans-animations': '*,*::before,*::after{animation:none!important;transition:none!important}',
};

test.skip(!process.env.E2E_ENGINE, 'diagnostic hors Chrome uniquement');

for (const [name, css] of Object.entries(VARIANTS)) {
  test(`diag ${name}`, async ({ page }) => {
    let crashed = false, navs = 0;
    page.on('crash', () => { crashed = true; });
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs++; });
    if (css) await page.addInitScript((c) => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = c; document.head.appendChild(s); }); }, css);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/');
    await page.waitForTimeout(5000).catch(() => {});
    console.log(`[diag] ${name} : plantage=${crashed} navigations=${navs}`);
  });
}
