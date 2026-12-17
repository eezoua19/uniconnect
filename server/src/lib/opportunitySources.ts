/**
 * Sources de référence pour UniOpportunités (stages, bourses, concours).
 * Décision de Lionel (16/12/2026) : le contenu s'appuie sur emploi.ci et sur les sites officiels de l'État ivoirien.
 *
 * Aucune collecte automatique : emploi.ci interdit les robots d'IA et ses pages de recherche dans son robots.txt,
 * et les portails de l'État n'offrent pas d'API publique. Les offres sont donc saisies ou importées (CSV)
 * par la Scolarité, avec le lien vers l'offre d'origine.
 */
export type OppKind = 'stage' | 'bourse' | 'concours' | 'formation' | 'emploi';
export type OppSource = { id: string; name: string; url: string; kinds: OppKind[]; official: boolean; description: string };

export const OPPORTUNITY_SOURCES: OppSource[] = [
  { id: 'emploi-ci', name: 'Emploi.ci', url: 'https://www.emploi.ci/', kinds: ['stage', 'emploi'], official: false,
    description: 'Site de référence des offres d’emploi et de stage en Côte d’Ivoire (site privé). Ses offres arrivent ici automatiquement, via la page « Opportunités d’emploi externes » de l’AEJ.' },
  { id: 'aej', name: 'Agence Emploi Jeunes (AEJ)', url: 'https://agenceemploijeunes.ci/', kinds: ['stage', 'emploi', 'formation'], official: true,
    description: 'Agence de l’État : stages école, Programme d’aide à l’embauche (PAE), stages d’immersion.' },
  { id: 'mae-bourses', name: 'Portail des bourses — ministère des Affaires étrangères', url: 'https://bourses.diplomatie.gouv.ci/', kinds: ['bourse'], official: true,
    description: 'Bourses de coopération internationale offertes aux étudiants ivoiriens (Chine, Maurice, Brésil, Algérie…).' },
  { id: 'fonction-publique', name: 'Ministère de la Fonction publique', url: 'https://www.fonctionpublique.gouv.ci/', kinds: ['concours'], official: true,
    description: 'Concours administratifs directs et professionnels, concours d’entrée à l’ENA.' },
  { id: 'deco', name: 'Direction des examens et concours (DECO)', url: 'https://www.men-deco.org/', kinds: ['concours'], official: true,
    description: 'Ministère de l’Éducation nationale : concours d’entrée dans les CAFOP, examens nationaux.' },
  { id: 'service-public', name: 'Service public de Côte d’Ivoire', url: 'https://www.servicepublic.gouv.ci/', kinds: ['bourse', 'concours'], official: true,
    description: 'Portail de l’administration : démarches pour les bourses (DOB) et les concours.' },
];

/** Domaines de l'État (et organismes publics) reconnus comme sources officielles. */
const OFFICIAL_HOSTS = ['agenceemploijeunes.ci', 'men-deco.org'];

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; }
}

/** Vrai si le lien pointe vers un site de l'État ivoirien (*.gouv.ci) ou un organisme public reconnu. */
export function isOfficialUrl(url: string | null | undefined): boolean {
  const h = hostOf(url);
  if (!h) return false;
  return h === 'gouv.ci' || h.endsWith('.gouv.ci') || OFFICIAL_HOSTS.some((o) => h === o || h.endsWith(`.${o}`));
}

/** Nom de la source déduit du lien quand il n'est pas fourni : nom connu, sinon le domaine. */
export function sourceNameFor(url: string | null | undefined): string | null {
  const h = hostOf(url);
  if (!h) return null;
  const known = OPPORTUNITY_SOURCES.find((s) => { const sh = hostOf(s.url)!; return h === sh || h.endsWith(`.${sh}`); });
  return known?.name ?? h;
}

/** Ajoute `official` (calculé depuis le lien) à une ligne d'opportunité. */
export function withProvenance<T extends { url?: string | null }>(row: T): T & { official: boolean } {
  return { ...row, official: isOfficialUrl(row.url) };
}
