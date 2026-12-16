import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ACCOUNTS, apiLogin, db } from './helpers';

// Éléments obligatoires avant mise en production : pages légales, consentement, 404, SEO, anti-spam, responsive.
// Ces tests partent d'un navigateur « vierge » : aucun choix de cookies enregistré.
test.use({ storageState: { cookies: [], origins: [] } });

const BANNER = 'Cookies et mesure d’audience';
const audienceCalls = (page: Page) => { const urls: string[] = []; page.on('request', (r) => { if (r.url().includes('/api/site/audience')) urls.push(r.url()); }); return urls; };
const hits = () => db<{ n: number }>('SELECT COALESCE(SUM(hits),0) AS n FROM audience_daily')[0].n;

test.describe('Pages légales', () => {
  for (const [path, h1] of [['/confidentialite', 'Politique de confidentialité'], ['/conditions', 'Conditions générales d’utilisation'], ['/cookies', 'Cookies et mesure d’audience']] as const) {
    test(`${path} : accessible sans connexion, titre d’onglet propre, contenu réel`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible();
      await expect(page).toHaveTitle(`${h1} | UniConnect`);
      await expect(page.locator('main h2').first()).toBeVisible();   // le contenu légal est chargé depuis le serveur
      expect((await page.locator('main').innerText()).length).toBeGreaterThan(800);
    });
  }

  test('confidentialité : éditeur et avertissement « projet étudiant » affichés, informations absentes signalées comme telles (rien d’inventé)', async ({ page }) => {
    await page.goto('/confidentialite');
    const main = page.locator('main');
    // Projet étudiant : l'éditeur est « Jeune Riche », l'avertissement « non officiel » est affiché, les coordonnées de l'UJA n'y figurent pas
    await expect(main).toContainText('Jeune Riche');
    await expect(main.getByRole('note')).toContainText('projet étudiant');
    await expect(main).not.toContainText('08 BP 2088');
    await expect(main).toContainText('non renseigné');
    await expect(main).toContainText('recherche documentaire interne');
    await expect(main).toContainText('30 jours');
  });

  test('connexion : les trois pages légales sont atteignables depuis le bas de page, puis retour', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByRole('region', { name: BANNER }).getByRole('button', { name: 'Refuser' }).click();   // le bandeau est fixé en bas : on le traite d'abord
    for (const [name, h1] of [['Confidentialité', 'Politique de confidentialité'], ['Conditions d’utilisation', 'Conditions générales d’utilisation'], ['Cookies', 'Cookies et mesure d’audience']] as const) {
      await page.getByRole('navigation', { name: 'Informations légales' }).getByRole('link', { name }).click();
      await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible();
      await page.getByRole('link', { name: 'Retour à la connexion' }).click();
      await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
    }
  });

  test('inscription : conditions et confidentialité sont cités avec des liens fonctionnels', async ({ page }) => {
    await page.goto('/inscription');
    await page.locator('form').getByRole('link', { name: 'conditions d’utilisation' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Conditions générales d’utilisation' })).toBeVisible();
  });
});

test.describe('Bandeau de consentement et mesure d’audience', () => {
  test('premier passage : bandeau visible, « Refuser » aussi accessible que « Accepter », et AUCUNE mesure avant le choix', async ({ page }) => {
    const calls = audienceCalls(page);
    await page.goto('/connexion');
    const banner = page.getByRole('region', { name: BANNER });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Refuser' })).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Accepter' })).toBeVisible();
    const before = hits();
    await page.goto('/inscription'); await page.waitForTimeout(500);
    expect(calls, 'aucune requête de mesure avant consentement').toEqual([]);
    expect(hits(), 'rien enregistré avant consentement').toBe(before);
  });

  test('refus : le bandeau disparaît, le choix est conservé au rechargement, rien n’est jamais envoyé', async ({ page }) => {
    const calls = audienceCalls(page);
    const before = hits();
    await page.goto('/connexion');
    await page.getByRole('region', { name: BANNER }).getByRole('button', { name: 'Refuser' }).click();
    await expect(page.getByRole('region', { name: BANNER })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('region', { name: BANNER })).toHaveCount(0);
    await page.goto('/inscription'); await page.goto('/confidentialite'); await page.waitForTimeout(500);
    expect(calls).toEqual([]);
    expect(hits()).toBe(before);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('uc-consent')!).audience)).toBe(false);
  });

  test('acceptation : les pages vues sont comptées (section seulement), puis le retrait du consentement les arrête', async ({ page }) => {
    const calls = audienceCalls(page);
    const before = hits();
    await page.goto('/connexion');
    await page.getByRole('region', { name: BANNER }).getByRole('button', { name: 'Accepter' }).click();
    // une page vue n'est comptée que si la page reste ouverte le temps d'envoyer le signal : on attend chaque comptage avant de partir
    await page.goto('/inscription');
    await expect.poll(hits).toBeGreaterThanOrEqual(before + 1);
    await page.goto('/confidentialite');
    await expect.poll(hits).toBeGreaterThanOrEqual(before + 2);
    expect(calls.length).toBeGreaterThanOrEqual(1);   // (l'écouteur peut manquer une requête émise pendant un changement de page : la base fait foi)
    const paths = db<{ path: string }>('SELECT path FROM audience_daily').map((r) => r.path);
    expect(paths).toEqual(expect.arrayContaining(['/inscription', '/confidentialite']));
    await page.goto('/cookies');
    await expect(page.getByText('Statut actuel :')).toContainText('acceptée');
    await page.getByRole('button', { name: 'Refuser' }).click();
    await expect(page.getByText('Statut actuel :')).toContainText('refusée');
    const mid = hits();
    await page.goto('/inscription'); await page.goto('/conditions'); await page.waitForTimeout(600);
    expect(hits()).toBe(mid);
  });

  test('le Super Administrateur voit le compteur, sans donnée personnelle', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.superadmin);
    await page.goto('/super');
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    const card = page.locator('.card', { has: page.getByRole('heading', { name: /Mesure d’audience/ }) });
    await expect(card).toContainText('Aucune adresse IP');
    await expect(card.getByRole('row').filter({ hasText: '/inscription' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Informations légales/ })).toBeVisible();
  });
});

test.describe('Page 404', () => {
  test('visiteur non connecté : vraie réponse HTTP 404, page dédiée, bouton qui ramène à la connexion', async ({ page }) => {
    const res = await page.goto('/cette-page-n-existe-pas');
    expect(res!.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeVisible();
    await expect(page).toHaveTitle(/Page introuvable/);
    await page.getByRole('link', { name: 'Aller à la connexion' }).click();
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  });
  test('utilisateur connecté : bouton de retour au tableau de bord et signalement possible', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/learn/inconnu/inconnu/x');
    await expect(page.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Signaler un problème' })).toBeVisible();
    await page.getByRole('link', { name: 'Retour au tableau de bord' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('Référencement et partage', () => {
  test('balises de la page de connexion : titre, description, canonical, Open Graph, image de partage réellement servie', async ({ request }) => {
    const html = await (await request.get('/connexion')).text();
    expect(html).toMatch(/<title>Connexion | UniConnect<\/title>/);
    expect(html).toMatch(/<meta name="description" content="[^"]{60,170}"/);
    expect(html).toContain('<link rel="canonical" href="http://localhost:4101/connexion" />');
    expect(html).toContain('property="og:image" content="http://localhost:4101/og-image.png"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    const img = await request.get('/og-image.png');
    expect(img.status()).toBe(200);
    expect(img.headers()['content-type']).toContain('image/png');
    const buf = await img.body();
    expect(buf.readUInt32BE(16)).toBe(1200); expect(buf.readUInt32BE(20)).toBe(630);
    expect(buf.length).toBeLessThan(150_000);
  });
  test('robots.txt, sitemap.xml et favicon répondent', async ({ request }) => {
    expect((await request.get('/robots.txt')).status()).toBe(200);
    const sm = await (await request.get('/sitemap.xml')).text();
    expect(sm).toContain('<loc>http://localhost:4101/confidentialite</loc>');
    const fav = await request.get('/favicon.ico');
    expect(fav.status()).toBe(200);
    expect(fav.headers()['content-type']).toContain('image/png');
  });
  test('chaque page publique a son propre titre', async ({ request }) => {
    const seen = new Set<string>();
    for (const p of ['/', '/connexion', '/inscription', '/confidentialite', '/conditions', '/cookies']) {
      const html = await (await request.get(p)).text();
      const t = /<title>([^<]*)<\/title>/.exec(html)![1];
      expect(seen.has(t), `titre dupliqué : ${t}`).toBe(false); seen.add(t);
    }
  });
});

test.describe('Anti-spam (formulaire réel)', () => {
  test('le champ piège est invisible, hors tabulation, et un robot qui le remplit ne crée aucun compte', async ({ page }) => {
    await page.goto('/inscription');
    const trap = page.locator('input[name="hp_check"]');
    await expect(trap).toHaveAttribute('tabindex', '-1');
    const box = await trap.boundingBox();
    expect(box === null || box.x + box.width < 0, 'champ piège hors de l’écran').toBe(true);
    await page.getByLabel('Prénom').fill('Robot'); await page.getByLabel('Nom', { exact: true }).fill('Spam');
    await page.getByLabel('Adresse e-mail').fill('robot.e2e@demo.uniconnect.ci'); await page.getByLabel('Matricule').fill('ROBOT001');
    await page.getByLabel('Filière').selectOption({ index: 1 }); await page.getByLabel('Niveau').selectOption({ index: 1 });
    await page.getByLabel('Mot de passe').fill('Str0ngPassword2026');
    await trap.evaluate((el: HTMLInputElement) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, 'http://spam.example'); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(2300);
    await page.getByRole('button', { name: 'Créer mon compte' }).click();
    await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();
    expect(db("SELECT COUNT(*) AS n FROM users WHERE email = 'robot.e2e@demo.uniconnect.ci'")[0].n).toBe(0);
    expect(db("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'security.spam_blocked'")[0].n).toBeGreaterThan(0);
  });
});

test.describe('Accessibilité et responsive des nouvelles pages', () => {
  for (const p of ['/confidentialite', '/conditions', '/cookies', '/page-inconnue']) {
    test(`axe (clair et sombre) ${p}`, async ({ page }) => {
      await page.goto(p);
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(400);
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} → ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' ; ')}`);
        expect(bad, `${p} (${scheme})`).toEqual([]);
      }
    });
  }
  for (const [name, size] of [['téléphone', { width: 375, height: 760 }], ['tablette', { width: 768, height: 1024 }], ['ordinateur', { width: 1280, height: 800 }]] as const) {
    test(`${name} : aucun débordement horizontal, bandeau compact et utilisable`, async ({ page }) => {
      await page.setViewportSize(size);
      for (const p of ['/connexion', '/inscription', '/confidentialite', '/conditions', '/cookies', '/page-inconnue']) {
        await page.goto(p);
        await page.waitForTimeout(400);
        const o = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, vw: document.documentElement.clientWidth }));
        expect(o.sw, `${p} déborde (${o.sw} > ${o.vw})`).toBeLessThanOrEqual(o.vw + 1);
      }
      await page.goto('/connexion');
      const box = await page.getByRole('region', { name: BANNER }).boundingBox();
      expect(box!.height).toBeLessThan(size.height * 0.45);
      expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
    });
  }
});
