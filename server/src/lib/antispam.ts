import type { Request, Response, NextFunction } from 'express';
import { audit } from './audit.ts';

/**
 * Protection anti-spam des formulaires publics (inscription, mot de passe oublié, renvoi de code), sans CAPTCHA tiers ni cookie :
 *  1. Champ piège (« hp_check ») : invisible pour une personne, rempli par la plupart des robots qui remplissent tous les champs.
 *  2. Délai minimal (formulaire d'inscription seulement : long à remplir) : le formulaire envoie l'heure d'affichage (`_ts`) ; une soumission
 *     en moins de 2 secondes n'est pas humaine. Pas appliqué aux formulaires courts (e-mail seul), où un gestionnaire de mots de passe peut aller vite.
 * Un robot détecté reçoit la MÊME réponse qu'une personne (rien ne lui indique qu'il est démasqué), mais rien n'est exécuté.
 * Limites assumées : ces deux pièges n'arrêtent que les robots qui utilisent le formulaire. Un script qui appelle directement l'API est
 * freiné par la limitation de débit (20 tentatives / 15 min / IP) et par le code à 6 chiffres envoyé à l'adresse e-mail réelle.
 * Pour un niveau supérieur (CAPTCHA), voir docs/MISE_EN_PRODUCTION.md.
 */
export const MIN_FILL_MS = 2000;

export function looksLikeBot(body: unknown, opts: { timing?: boolean } = {}, nowMs = Date.now()): 'honeypot' | 'too_fast' | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.hp_check === 'string' && b.hp_check.trim() !== '') return 'honeypot';
  if (opts.timing && b._ts !== undefined) {
    const t = Number(b._ts);
    if (!Number.isFinite(t) || nowMs - t < MIN_FILL_MS) return 'too_fast';
  }
  return null;
}

/** Intercepte les soumissions suspectes : `reply` fournit la réponse « normale » renvoyée au robot. */
export function spamGuard(reply: (res: Response) => void, opts: { timing?: boolean } = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const why = looksLikeBot(req.body, opts);
    if (!why) return next();
    audit(req, 'security.spam_blocked', null, null, { route: req.path, why }, 'warning');
    reply(res);
  };
}
