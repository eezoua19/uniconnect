import { useSyncExternalStore } from 'react';

/**
 * Consentement aux cookies et traceurs.
 *
 * UniConnect n'utilise AUCUN cookie ni stockage publicitaire. Un seul traitement est facultatif : la mesure d'audience (compteur de pages
 * vues, sans adresse IP ni identifiant). Tant que la personne n'a pas dit oui, aucune requête de mesure n'est envoyée. Le choix (accepté
 * ou refusé) est conservé 6 mois dans le navigateur, puis redemandé, et peut être modifié à tout moment depuis la page « Cookies ».
 * Les cookies et stockages strictement nécessaires (session, thème, mode hors connexion) ne demandent pas de consentement.
 */
const KEY = 'uc-consent';
const MONTHS = 6;
export interface Consent { v: 1; audience: boolean; at: string }

const listeners = new Set<() => void>();
let snapshot: string | null = null;
function read(): string | null { try { return localStorage.getItem(KEY); } catch { return null; } }
function emit() { snapshot = read(); listeners.forEach((l) => l()); }

export function parseConsent(raw: string | null, now = Date.now()): Consent | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Consent;
    if (c?.v !== 1 || typeof c.audience !== 'boolean' || Number.isNaN(Date.parse(c.at))) return null;
    const expires = new Date(c.at); expires.setMonth(expires.getMonth() + MONTHS);
    return expires.getTime() > now ? c : null;   // choix trop ancien : on redemande
  } catch { return null; }
}

export function getConsent(): Consent | null { return parseConsent(read()); }

export function setConsent(audience: boolean) {
  const c: Consent = { v: 1, audience, at: new Date().toISOString() };
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* stockage indisponible : le choix ne sera pas conservé, la mesure reste désactivée */ }
  emit();
}

export function useConsent(): { consent: Consent | null; decided: boolean } {
  const raw = useSyncExternalStore(
    (cb) => { listeners.add(cb); window.addEventListener('storage', cb); return () => { listeners.delete(cb); window.removeEventListener('storage', cb); }; },
    () => (snapshot = read()),
    () => null,
  );
  const consent = parseConsent(raw);
  return { consent, decided: consent !== null };
}

/** Envoie une page vue anonyme, SEULEMENT si la personne a accepté la mesure d'audience. */
export function trackPage(pathname: string) {
  if (getConsent()?.audience !== true) return;
  fetch('/api/site/audience', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: pathname }), keepalive: true, credentials: 'omit' }).catch(() => { /* non bloquant */ });
}
