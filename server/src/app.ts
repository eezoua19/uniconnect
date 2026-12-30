import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { sessionMiddleware } from './lib/auth.ts';
import { errorHandler, HttpError } from './lib/http.ts';
import { registerIntegrations } from './integrations.ts';
import { csrfGuard } from './lib/csrf.ts';

import { router as auth } from './modules/auth.ts';
import { router as passkeys } from './modules/passkeys.ts';
import { router as learn } from './modules/learn.ts';
import { router as lost } from './modules/lost.ts';
import { router as campus } from './modules/campus.ts';
import { router as chat } from './modules/chat.ts';
import { router as chatPlus } from './modules/chatPlus.ts';
import { router as planning } from './modules/planning.ts';
import { router as groups } from './modules/groups.ts';
import { router as assist } from './modules/assist.ts';
import { router as copilot } from './modules/copilot.ts';
import { router as push } from './modules/push.ts';
import { router as brand, brandAssets } from './modules/brand.ts';
import { router as map } from './modules/map.ts';
import { router as market } from './modules/market.ts';
import { router as admissions } from './modules/admissions.ts';
import { router as idcard } from './modules/id.ts';
import { router as attendance } from './modules/attendance.ts';
import { router as progress } from './modules/progress.ts';
import { router as events } from './modules/events.ts';
import { router as offline } from './modules/offline.ts';
import { router as opportunities } from './modules/opportunities.ts';
import { router as support } from './modules/support.ts';
import { router as search } from './modules/search.ts';
import { router as notifications } from './modules/notifications.ts';
import { router as files } from './modules/files.ts';
import { router as dashboard } from './modules/dashboard.ts';
import { router as admin } from './modules/admin.ts';
import { router as superadmin } from './modules/superadmin.ts';
import { router as privacy } from './modules/privacy.ts';
import { router as automation } from './modules/automation.ts';
import { router as social } from './modules/social.ts';
import { router as games } from './modules/games.ts';
import { router as tournaments } from './modules/tournaments.ts';
import { router as status } from './modules/status.ts';
import { router as site, seoRoutes, renderIndex, isKnownPage } from './modules/site.ts';

let integrationsReady = false;

export function createApp() {
  if (!integrationsReady) { registerIntegrations(); integrationsReady = true; }
  const app = express();
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  // HTTPS obligatoire : toute requête arrivée en clair (vue par le proxy de confiance) est redirigée. La sonde de santé reste en clair.
  if (config.forceHttps) {
    const host = new URL(config.publicUrl).host;   // jamais l'en-tête Host de la requête (redirection ouverte)
    app.use((req, res, next) => {
      if (req.secure || req.path === '/api/health') return next();
      if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(308, `https://${host}${req.originalUrl}`);
      res.status(403).json({ error: { code: 'https_required', message: 'Cette API n’est accessible qu’en HTTPS.' } });
    });
  }
  app.use(helmet({
    contentSecurityPolicy: config.isProd
      ? { directives: {
          defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'"], scriptSrc: ["'self'", "'wasm-unsafe-eval'"],   // 'wasm-unsafe-eval' : lecture du texte des images (WebAssembly, fichiers hébergés ici) ; aucun script en ligne ni externe
          styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"],
          baseUri: ["'self'"], formAction: ["'self'"], manifestSrc: ["'self'"], workerSrc: ["'self'"],
          frameSrc: ['https://www.google.com', 'https://maps.google.com'],   // carte du campus (Google Maps intégré)
          upgradeInsecureRequests: config.forceHttps ? [] : null,
        } }
      : false,
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: config.forceHttps ? { maxAge: 31_536_000, includeSubDomains: true } : false,
  }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()');
    next();
  });
  app.use(compression());                    // gzip/deflate des réponses > 1 ko (JSON, JS, CSS)
  app.use(express.json({ limit: '1mb' }));   // JSON uniquement : pas de corps « formulaire » (vecteur CSRF classique)
  app.use('/api', csrfGuard);
  app.use(cookieParser());
  app.use(sessionMiddleware);

  const isTest = process.env.NODE_ENV === 'test';
  // Limite globale : une personne connectée est comptée PAR COMPTE (600/min), un visiteur anonyme par adresse IP (300/min).
  // Sur le Wi-Fi d'un campus (une seule adresse publique) ou derrière un proxy, des centaines d'étudiants ne se bloquent donc plus entre eux.
  app.use('/api', rateLimit({
    windowMs: 60_000, limit: (req) => (isTest ? 100000 : req.user ? 600 : 300), standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (req) => (req.user ? `u${req.user.id}` : ipKeyGenerator(req.ip ?? '')),
    message: { error: { code: 'rate_limited', message: 'Trop de requêtes, patientez un instant.' } },
  }));
  // Derrière un proxy (Render, Nginx…) sans TRUST_PROXY, toutes les requêtes semblent venir de la même adresse : les limites par IP
  // (visiteurs anonymes, connexion) s'appliqueraient alors à TOUT le monde ensemble. On le signale une fois dans les journaux.
  let proxyWarned = false;
  app.use((req, _res, next) => {
    if (!proxyWarned && config.isProd && config.trustProxy === 0 && req.headers['x-forwarded-for']) {
      proxyWarned = true;
      console.warn('[⚠] En-tête X-Forwarded-For reçu alors que TRUST_PROXY=0 : un proxy est devant le serveur. Réglez TRUST_PROXY=1 (nombre de proxys), sinon les limites par adresse IP s\'appliquent à tous les utilisateurs ensemble.');
    }
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'UniConnect', time: new Date().toISOString() }));

  app.use('/api/auth/passkeys', passkeys);
  app.use('/api/auth', auth);
  app.use('/api/learn', learn);
  app.use('/api/lost', lost);
  app.use('/api/campus', campus);
  app.use('/api/chat', chat);
  app.use('/api/chat', chatPlus);
  app.use('/api/planning', planning);
  app.use('/api/groups', groups);
  app.use('/api/assist', assist);
  app.use('/api/copilot', copilot);
  app.use('/api/push', push);
  app.use('/api/brand', brand);
  app.use('/api/map', map);
  app.use('/api/id', idcard);
  app.use('/api/attendance', attendance);
  app.use('/api/progress', progress);
  app.use('/api/events', events);
  app.use('/api/offline', offline);
  app.use('/api/opportunities', opportunities);
  app.use('/api/support', support);
  app.use('/api/search', search);
  app.use('/api/notifications', notifications);
  app.use('/api/files', files);
  app.use('/api/dashboard', dashboard);
  app.use('/api/admin', admin);
  app.use('/api/superadmin', superadmin);
  app.use('/api/privacy', privacy);
  app.use('/api/automation', automation);
  app.use('/api/social', social);
  app.use('/api/games', games);
  app.use('/api/tournaments', tournaments);
  app.use('/api/market', market);
  app.use('/api/admissions', admissions);
  app.use('/api/status', status);
  app.use('/api/site', site);

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Route introuvable', 'not_found')));

  app.use(seoRoutes);                        // /robots.txt et /sitemap.xml
  app.use(brandAssets);                      // logo personnalisé (/icons/*.png) : prioritaire sur les fichiers d'origine

  // Service du frontend compilé en production (SPA fallback)
  if (fs.existsSync(config.webDist)) {
    app.use(express.static(config.webDist, {
      maxAge: config.isProd ? '1h' : 0,
      index: false,
      setHeaders: (res, file) => {
        // Les ressources /assets sont hachées (immuables) ; le service worker doit toujours être revalidé pour se mettre à jour
        if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else if (file.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
      },
    }));
    // Toute adresse d'une page de l'application renvoie la même coquille, avec les balises SEO / partage de CETTE page.
    // Une adresse inconnue reçoit le code 404 (l'application affiche alors sa page « introuvable ») pour ne pas être indexée à tort.
    app.get(/^(?!\/api|\/socket\.io).*/, (req, res) => {
      const html = renderIndex(req);
      if (html === null) return res.sendFile(path.join(config.webDist, 'index.html'));
      res.setHeader('Cache-Control', 'no-cache');
      res.status(isKnownPage(req.path) ? 200 : 404).type('html').send(html);
    });
  }

  app.use(errorHandler);
  return app;
}
