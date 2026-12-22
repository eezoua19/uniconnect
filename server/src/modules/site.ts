import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { all, get, run, now } from '../db.ts';
import { config, aiEnabled } from '../config.ts';
import { parse, HttpError } from '../lib/http.ts';
import { accentProblem } from '../lib/color.ts';
import { mailEnabled } from '../lib/mailer.ts';

/**
 * Éléments « publics » du site : informations légales, mesure d'audience sans donnée personnelle, robots.txt, sitemap.xml,
 * et balises de partage / référencement injectées dans la page d'accueil de l'application.
 */
export const router = Router();        // monté sur /api/site
export const seoRoutes = Router();     // monté à la racine : /robots.txt, /sitemap.xml

const setting = (k: string, d = '') => get<{ value: string }>('SELECT value FROM settings WHERE key = ?', k)?.value ?? d;
const siteUrl = () => config.publicUrl.replace(/\/+$/, '');

// ─────────────────────────── Pages publiques (référencement) ───────────────────────────
interface PageMeta { path: string; title: string; description: string; index: boolean; sitemap: boolean }
export const PUBLIC_PAGES: PageMeta[] = [
  { path: '/', title: 'UniConnect | L’appli des étudiants de l’UJA – CERAP', description: 'Emploi du temps, cours, messagerie, événements et entraide : l’appli qui connecte les étudiants de l’Université Jésuite d’Abidjan (CERAP). Projet étudiant de Jeune Riche, non officiel.', index: true, sitemap: true },
  { path: '/connexion', title: 'Connexion | UniConnect', description: 'Connectez-vous à votre espace UniConnect pour retrouver vos cours, votre emploi du temps et vos messages.', index: true, sitemap: true },
  { path: '/inscription', title: 'Créer un compte étudiant | UniConnect', description: 'Étudiants : créez votre compte UniConnect et confirmez votre adresse e-mail par un code à 6 chiffres.', index: true, sitemap: true },
  { path: '/pre-inscription', title: 'Pré-inscription | UniConnect', description: 'Futurs étudiants : déposez votre demande de pré-inscription et suivez son état avec votre code de dossier.', index: true, sitemap: true },
  { path: '/mot-de-passe-oublie', title: 'Mot de passe oublié | UniConnect', description: 'Recevez par e-mail un code à 6 chiffres pour choisir un nouveau mot de passe.', index: false, sitemap: false },
  { path: '/confidentialite', title: 'Politique de confidentialité | UniConnect', description: 'Quelles données personnelles UniConnect traite, pourquoi, combien de temps, et comment exercer vos droits.', index: true, sitemap: true },
  { path: '/conditions', title: 'Conditions générales d’utilisation | UniConnect', description: 'Règles d’utilisation de la plateforme UniConnect : comptes, usages autorisés, responsabilités.', index: true, sitemap: true },
  { path: '/cookies', title: 'Cookies et mesure d’audience | UniConnect', description: 'Les cookies et stockages utilisés par UniConnect, ceux qui sont facultatifs, et comment gérer votre choix.', index: true, sitemap: true },
];
const BY_PATH = new Map(PUBLIC_PAGES.map((p) => [p.path, p]));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

seoRoutes.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    ...PUBLIC_PAGES.filter((p) => p.index && p.path !== '/').map((p) => `Allow: ${p.path}`),
    'Disallow: /api/',
    'Disallow: /socket.io/',
    'Disallow: /verifier/',
    '',
    `Sitemap: ${siteUrl()}/sitemap.xml`,
    '',
  ].join('\n'));
});

seoRoutes.get('/sitemap.xml', (_req, res) => {
  const urls = PUBLIC_PAGES.filter((p) => p.sitemap).map((p) => `  <url><loc>${esc(siteUrl() + (p.path === '/' ? '/' : p.path))}</loc></url>`);
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
});

// Les navigateurs demandent /favicon.ico sans qu'on le leur indique : on sert l'icône de marque (donc le logo personnalisé du Super Administrateur).
seoRoutes.get('/favicon.ico', (req, _res, next) => { req.url = '/icons/icon-192.png'; next(); });

let indexHtml: string | null = null;
let indexMtime = 0;
/** Page d'accueil de l'application avec titre, description, adresse canonique et balises de partage propres à l'adresse demandée. */
export function renderIndex(req: Request): string | null {
  // Relu quand le fichier change (après un nouveau build) : plus besoin de redémarrer le serveur
  const f = path.join(config.webDist, 'index.html');
  const mtime = fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0;
  if (!mtime) return null;
  if (indexHtml === null || mtime !== indexMtime) { indexHtml = fs.readFileSync(f, 'utf8'); indexMtime = mtime; }
  const p = req.path.replace(/\/+$/, '') || '/';
  const page = BY_PATH.get(p);
  const site = setting('institution.name', 'UniConnect');
  const title = page?.title ?? 'UniConnect';
  const description = page?.description ?? 'Espace privé UniConnect : connexion requise.';
  const url = siteUrl() + (page ? (p === '/' ? '/' : p) : '/');
  const tags = [
    `<meta name="robots" content="${page?.index ? 'index,follow' : 'noindex,nofollow'}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta property="og:site_name" content="${esc(site)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${esc(siteUrl())}/og-image.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="UniConnect : cours, emploi du temps, messagerie et démarches de l’université au même endroit" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(title)}" />`,
    `<meta name="twitter:description" content="${esc(description)}" />`,
    `<meta name="twitter:image" content="${esc(siteUrl())}/og-image.png" />`,
  ].join('\n    ');
  return indexHtml
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(description)}" />`)
    .replace('<!--seo-->', tags);
}

// ─────────────────────────── Informations légales (publiques) ───────────────────────────
/** Clés modifiables par le Super Administrateur (Paramètres) : AUCUNE valeur n'est inventée, ce qui n'est pas renseigné reste vide. */
export const LEGAL_KEYS = ['legal.publisher', 'legal.representative', 'legal.address', 'legal.email', 'legal.phone', 'legal.host', 'legal.dpo_email', 'legal.notice'] as const;

router.get('/legal', (_req, res) => {
  const legal = Object.fromEntries(LEGAL_KEYS.map((k) => [k.slice(6), setting(k)]));
  res.json({
    institution: setting('institution.name', 'UniConnect'),
    legal,
    processing: {
      aiEnabled: aiEnabled(), aiProvider: aiEnabled() ? config.ai.provider : null,
      pushEnabled: config.push.enabled, emailConfigured: mailEnabled(),
      retentionDays: config.retention, sessionDays: config.sessionDays,
      registrationDomain: config.registrationDomain || null,
    },
    updatedAt: '2026-11-26',
  });
});

/** Couleur principale de l'établissement (publique : la page de connexion l'applique aussi). Vide = couleur d'origine. */
router.get('/theme', (_req, res) => {
  const v = setting('brand.accent');
  // demo : la base contient des contenus de démonstration (activé par le seed, désactivable en Super administration).
  res.json({ accent: v && !accentProblem(v) ? v : null, demo: setting('demo.mode') === 'true' });
});
export function validateAccent(value: string) {
  if (value === '') return;
  const problem = accentProblem(value);
  if (problem) throw new HttpError(422, problem, 'validation', { 'brand.accent': problem });
}

// ─────────────────────────── Mesure d'audience sans donnée personnelle ───────────────────────────
// Ne compte que des pages vues, par jour et par section. Le navigateur n'appelle cette route qu'après consentement.
const SECTIONS = new Set(['', 'connexion', 'inscription', 'mot-de-passe-oublie', 'confidentialite', 'conditions', 'cookies', 'learn', 'trouve', 'campus', 'chat', 'planning', 'groupes', 'assistant', 'carte', 'carte-etudiant', 'presence', 'progression', 'evenements', 'opportunites', 'support', 'profil', 'hors-ligne', 'admin', 'super', 'communaute', 'jeux']);
const SPA_ONLY = new Set(['confirmer-email', 'reinitialiser', 'mfa', 'verifier']);
/** Vrai si la première section de l'adresse correspond à une page de l'application (sinon le serveur répond 404 avec la page « introuvable »). */
export function isKnownPage(p: string) {
  const first = p.split('/')[1] ?? '';
  return SECTIONS.has(first) || SPA_ONLY.has(first);
}
const hitLimiter = rateLimit({ windowMs: 60_000, limit: config.env === 'test' ? 10000 : 60, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Trop de requêtes.' } } });

router.post('/audience', hitLimiter, (req: Request, res: Response) => {
  const { path: p } = parse(z.object({ path: z.string().max(200) }), req.body);
  const section = '/' + (p.split(/[?#]/)[0].split('/')[1] ?? '');
  const name = section.slice(1);
  if (SECTIONS.has(name)) {
    const day = new Date().toISOString().slice(0, 10);
    run('INSERT INTO audience_daily(day, path, hits) VALUES (?,?,1) ON CONFLICT(day, path) DO UPDATE SET hits = hits + 1', day, section);
  }
  res.status(204).end();
});

/** Résumé pour l'administration : pages vues sur N jours, par section et par jour. */
export function audienceSummary(days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  return {
    days,
    total: get<{ n: number }>('SELECT COALESCE(SUM(hits),0) AS n FROM audience_daily WHERE day >= ?', since)!.n,
    bySection: all('SELECT path, SUM(hits) AS hits FROM audience_daily WHERE day >= ? GROUP BY path ORDER BY hits DESC LIMIT 30', since),
    byDay: all('SELECT day, SUM(hits) AS hits FROM audience_daily WHERE day >= ? GROUP BY day ORDER BY day', since),
    note: 'Pages vues uniquement, comptées après consentement. Aucune adresse IP, aucun identifiant ni cookie n’est enregistré : on ne peut pas compter des visiteurs uniques.',
    generatedAt: now(),
  };
}
