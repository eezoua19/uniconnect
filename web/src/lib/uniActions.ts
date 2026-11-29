/**
 * Actions proposées par Uni. Le serveur ne renvoie que des clés d'une liste fermée (vérifiées contre les droits) ;
 * les chemins sont construits ICI, jamais fournis par le modèle. Rien n'est exécuté sans un clic.
 */
export type UniAction =
  | { type: 'navigate'; page: string; label: string; anchor?: string }
  | { type: 'ticket'; label: string; subject: string; description: string }
  | { type: 'lost'; label: string; kind: 'lost' | 'found'; title: string; location: string };

export const PAGE_PATH: Record<string, string> = {
  dashboard: '/', planning: '/planning', learn: '/learn', assignments: '/learn/devoirs', chat: '/chat', campus: '/campus',
  events: '/evenements', lost: '/trouve', opportunities: '/opportunites', map: '/carte', card: '/carte-etudiant',
  attendance: '/presence', progress: '/progression', support: '/support', groups: '/groupes', profile: '/profil',
};

/** Chemin (avec requête) à ouvrir pour une action ; null si la clé de page est inconnue. */
export function actionPath(a: UniAction): string | null {
  if (a.type === 'navigate') return PAGE_PATH[a.page] ?? null;
  if (a.type === 'ticket') return `/support/nouveau?${new URLSearchParams({ subject: a.subject, description: a.description })}`;
  return `/trouve?${new URLSearchParams({ declare: '1', kind: a.kind, title: a.title, location: a.location })}`;
}

/** Demande à la mascotte d'aller montrer un élément de la page (attribut data-uni). */
export function pointAt(anchor: string) {
  // « en attente » : la mascotte peut ne pas encore être montée si la page vient de changer
  (window as any).__uniPoint = { anchor, at: Date.now() };
  window.dispatchEvent(new CustomEvent('uc:uni-point', { detail: { anchor } }));
}
export function takePendingPoint(maxAgeMs = 6000): string | null {
  const p = (window as any).__uniPoint as { anchor: string; at: number } | undefined;
  (window as any).__uniPoint = undefined;
  return p && Date.now() - p.at < maxAgeMs ? p.anchor : null;
}
