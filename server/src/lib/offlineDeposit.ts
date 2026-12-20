/**
 * Dépôt de devoir préparé sans réseau. L'heure de l'appareil, enregistrée au moment où l'étudiant a validé son dépôt, sert à juger le retard :
 * sinon un travail rendu à temps hors connexion serait refusé parce que le réseau est revenu après l'échéance.
 * Cette heure ne peut pas être vérifiée ; elle n'est donc admise que dans une fenêtre limitée (jamais dans le futur, jamais plus de 48 h dans le passé),
 * sinon l'heure du serveur s'applique. L'enseignant voit toujours qu'il s'agit d'un dépôt hors ligne et l'heure de l'appareil.
 */
export const OFFLINE_GRACE_MS = 48 * 3600_000;
const SKEW_MS = 5 * 60_000;

export function offlineDeposit(clientIso: string, dueIso: string, nowMs = Date.now()): { iso: string; late: boolean } | null {
  const t = Date.parse(clientIso);
  if (!Number.isFinite(t) || t > nowMs + SKEW_MS || nowMs - t > OFFLINE_GRACE_MS) return null;
  const at = Math.min(t, nowMs);
  return { iso: new Date(at).toISOString(), late: at > Date.parse(dueIso) };
}
