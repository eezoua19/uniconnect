import { useSyncExternalStore } from 'react';

/**
 * Réglages d'affichage personnels, conservés sur cet appareil (jamais envoyés au serveur) :
 *  - thème : automatique (suit le système), clair ou sombre ;
 *  - taille du texte ; contraste renforcé ; animations réduites.
 * Ils sont appliqués dès le démarrage (main.tsx) pour que la page de connexion les respecte aussi.
 */
export type Theme = 'system' | 'light' | 'dark';
export interface Display { theme: Theme; size: 'normal' | 'large' | 'xlarge'; contrast: 'normal' | 'high'; motion: 'auto' | 'reduce'; font: 'default' | 'readable'; spacing: 'normal' | 'wide'; leading: 'normal' | 'relaxed' }
const KEY = 'uc-display';
const THEME_KEY = 'uc-theme';           // clé historique : 'light' ou 'dark' ; absente = automatique
const DEFAULT: Display = { theme: 'system', size: 'normal', contrast: 'normal', motion: 'auto', font: 'default', spacing: 'normal', leading: 'normal' };
const SIZE_PCT = { normal: '100%', large: '112.5%', xlarge: '125%' } as const;

let cache: Display | null = null;
const listeners = new Set<() => void>();

function read(): Display {
  const d = { ...DEFAULT };
  try {
    const t = localStorage.getItem(THEME_KEY);
    d.theme = t === 'light' || t === 'dark' ? t : 'system';
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (['normal', 'large', 'xlarge'].includes(o.size)) d.size = o.size;
    if (o.contrast === 'high') d.contrast = 'high';
    if (o.motion === 'reduce') d.motion = 'reduce';
    if (o.font === 'readable') d.font = 'readable';
    if (o.spacing === 'wide') d.spacing = 'wide';
    if (o.leading === 'relaxed') d.leading = 'relaxed';
  } catch { /* stockage indisponible : réglages par défaut */ }
  return d;
}
export const getDisplay = (): Display => (cache ??= read());

export const prefersDark = () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
export const effectiveDark = (d = getDisplay()) => (d.theme === 'system' ? prefersDark() : d.theme === 'dark');

/** Pose les attributs sur <html> : le CSS fait le reste. */
export function applyDisplay(d = getDisplay()) {
  const r = document.documentElement;
  if (d.theme === 'system') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', d.theme);
  r.style.fontSize = SIZE_PCT[d.size];
  if (d.contrast === 'high') r.setAttribute('data-contrast', 'high'); else r.removeAttribute('data-contrast');
  if (d.motion === 'reduce') r.setAttribute('data-motion', 'reduce'); else r.removeAttribute('data-motion');
  if (d.font === 'readable') r.setAttribute('data-font', 'readable'); else r.removeAttribute('data-font');
  if (d.spacing === 'wide') r.setAttribute('data-spacing', 'wide'); else r.removeAttribute('data-spacing');
  if (d.leading === 'relaxed') r.setAttribute('data-leading', 'relaxed'); else r.removeAttribute('data-leading');
}

function commit(next: Display) {
  cache = next;
  try {
    if (next.theme === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next.theme);
    localStorage.setItem(KEY, JSON.stringify({ size: next.size, contrast: next.contrast, motion: next.motion, font: next.font, spacing: next.spacing, leading: next.leading }));
  } catch { /* stockage indisponible : le réglage vaut pour cette session seulement */ }
  applyDisplay(next);
  listeners.forEach((l) => l());
}

const reduced = () => getDisplay().motion === 'reduce' || (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

/** Change le thème. Quand le navigateur sait le faire, un cercle de la nouvelle couleur s'étend depuis le bouton ; sinon, un fondu court. */
export function setTheme(theme: Theme, from?: { x: number; y: number }) {
  const next = { ...getDisplay(), theme };
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (reduced()) { commit(next); return; }
  if (doc.startViewTransition && from) {
    const t = doc.startViewTransition(() => commit(next));
    t.ready.then(() => {
      const radius = Math.hypot(Math.max(from.x, window.innerWidth - from.x), Math.max(from.y, window.innerHeight - from.y));
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${radius}px at ${from.x}px ${from.y}px)`] },
        { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' },
      );
    }).catch(() => { /* transition annulée : le thème est déjà appliqué */ });
    return;
  }
  const r = document.documentElement;
  r.classList.add('theme-switching');
  commit(next);
  window.setTimeout(() => r.classList.remove('theme-switching'), 320);
}

export function setDisplay(patch: Partial<Omit<Display, 'theme'>>) { commit({ ...getDisplay(), ...patch }); }

export function useDisplay(): Display {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    getDisplay,
    () => DEFAULT,
  );
}
