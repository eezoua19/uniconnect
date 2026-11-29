import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.ts';

/**
 * Défense CSRF en profondeur (en plus de SameSite=Lax) : une requête qui MODIFIE des données est refusée si le navigateur
 * indique qu'elle provient d'un autre site (Sec-Fetch-Site) ou d'une origine non reconnue (Origin).
 * Les clients non navigateurs (curl, tests) n'envoient aucun de ces en-têtes et ne sont pas concernés : sans cookie volé,
 * ils n'ont de toute façon aucun pouvoir d'usurpation.
 */
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function originOf(url: string) {
  try { return new URL(url).origin; } catch { return ''; }
}

export function csrfGuard(req: Request, res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next();
  const site = req.get('sec-fetch-site');
  if (site === 'cross-site') return deny(res);
  const origin = req.get('origin');
  if (origin && origin !== 'null') {
    // derrière un proxy de confiance (TRUST_PROXY), req.host / req.protocol lisent X-Forwarded-Host / X-Forwarded-Proto
    const host = config.trustProxy > 0 ? req.host : req.get('host');
    const allowed = new Set([originOf(config.publicUrl), `${req.protocol}://${host}`]);
    if (!allowed.has(origin)) return deny(res);
  } else if (origin === 'null') return deny(res);
  next();
}

function deny(res: Response) {
  res.status(403).json({ error: { code: 'csrf', message: 'Requête refusée : origine non autorisée' } });
}
