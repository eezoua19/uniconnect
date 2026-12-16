import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { accentCss, accentProblem } from '../lib/accent';

/** Logo de l'établissement : image personnalisée par le Super Administrateur, sinon le motif d'origine (deux anneaux). */
export function useBrand() {
  return useQuery({ queryKey: ['brand'], queryFn: () => api.get('/brand') as Promise<{ custom: boolean; version: string | null }>, staleTime: 60_000, retry: false });
}

export function BrandMark() {
  const { data } = useBrand();
  return data?.custom
    ? <img className="brand-mark brand-img" src={`/icons/icon-192.png?v=${data.version}`} alt="" width={30} height={30} />
    : <span className="brand-mark" />;
}

/** Met à jour l'icône de l'onglet et l'icône d'écran d'accueil iOS quand le logo change (la page n'est pas rechargée). */
export function BrandSync() {
  const { data } = useBrand();
  useEffect(() => {
    const set = (rel: string, href: string, type?: string) => {
      let l = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      if (!l) { l = document.createElement('link'); l.rel = rel; document.head.appendChild(l); }
      l.href = href; if (type) l.type = type;
    };
    if (data?.custom) {
      set('icon', `/icons/icon-192.png?v=${data.version}`, 'image/png');
      set('apple-touch-icon', `/icons/apple-touch-icon.png?v=${data.version}`);
    } else if (data) {
      set('icon', '/icons/icon.svg', 'image/svg+xml');
      set('apple-touch-icon', '/icons/apple-touch-icon.png');
    }
  }, [data?.custom, data?.version]);
  return null;
}

type SiteTheme = { accent: string | null; demo?: boolean };
const useSiteTheme = () => useQuery({ queryKey: ['theme'], queryFn: () => api.get('/site/theme') as Promise<SiteTheme>, staleTime: 5 * 60_000, retry: false });

/**
 * Pastille « Démo » : signale une fois pour toutes que la base contient des contenus de démonstration,
 * au lieu d'un préfixe « [Démo] » dans chaque titre. Désactivable en Super administration → Paramètres.
 */
export function DemoBadge() {
  const { data } = useSiteTheme();
  if (!data?.demo) return null;
  return <span className="badge warning demo-badge" title="Certaines annonces, offres et événements sont des exemples, pas des informations réelles.">Démo</span>;
}

/** Couleur principale choisie par le Super Administrateur : appliquée partout (connexion comprise), uniquement si elle respecte les contrastes. */
export function AccentSync() {
  const { data } = useSiteTheme();
  useEffect(() => {
    let el = document.getElementById('uc-accent') as HTMLStyleElement | null;
    const accent = data?.accent && !accentProblem(data.accent) ? data.accent : null;
    if (!accent) { el?.remove(); return; }
    if (!el) { el = document.createElement('style'); el.id = 'uc-accent'; document.head.appendChild(el); }
    el.textContent = accentCss(accent);
  }, [data?.accent]);
  return null;
}
