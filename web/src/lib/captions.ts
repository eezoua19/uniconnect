import { useSyncExternalStore } from 'react';
import { getSocket, onSocket } from './socket';

/**
 * Sous-titres en direct d'un appel de groupe.
 *  - Recevoir : on affiche ce que les autres ont choisi de transcrire (rien ne coûte à la vie privée de celui qui lit).
 *  - Émettre : le navigateur transcrit la voix de la personne (reconnaissance vocale intégrée) et seul le TEXTE part vers les autres, par le serveur,
 *    sans être enregistré. Attention : sur Chrome et Edge, c'est le fournisseur du navigateur qui transcrit, donc l'audio quitte l'appareil.
 *    Pour cette raison l'émission est désactivée tant que la personne ne l'a pas choisie, à chaque appel.
 */
export interface Caption { userId: number; name: string; text: string; at: number }
const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
export const captionsSupported = () => !!SR;

interface S { show: boolean; send: boolean; lines: Caption[]; error: string }
let state: S = { show: false, send: false, lines: [], error: '' };
const subs = new Set<() => void>();
const set = (p: Partial<S>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useCaptions = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

const MAX_LINES = 3, TTL_MS = 7000;
let wired = false, convId: number | null = null, rec: any = null, wantSend = false, sweep: number | undefined;

/** Une ligne par personne : sa dernière phrase remplace la précédente ; les lignes anciennes disparaissent. */
export function pushCaption(c: Caption) {
  const others = state.lines.filter((l) => l.userId !== c.userId && c.at - l.at < TTL_MS);
  set({ lines: [...others, c].slice(-MAX_LINES) });
}

function wire() {
  if (wired) return; wired = true;
  onSocket('gcall:caption', (m) => {
    if (!state.show || m.conversationId !== convId || typeof m.text !== 'string') return;
    pushCaption({ userId: m.from, name: String(m.name ?? ''), text: m.text.slice(0, 240), at: Date.now() });
  });
}

function startRec() {
  if (!SR || rec || !wantSend || convId == null) return;
  const r = new SR();
  r.lang = 'fr-FR'; r.continuous = true; r.interimResults = true;
  let lastSent = 0;
  r.onresult = (e: any) => {
    const res = e.results[e.results.length - 1];
    const text = String(res[0]?.transcript ?? '').trim();
    const now = Date.now();
    // résultats provisoires au plus 3 fois par seconde ; le résultat définitif part toujours
    if (!text || (!res.isFinal && now - lastSent < 330)) return;
    lastSent = now;
    getSocket()?.emit('gcall:caption', { conversationId: convId, text: text.slice(-240), final: !!res.isFinal });
  };
  r.onerror = (e: any) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wantSend = false; set({ send: false, error: 'Le micro ou la transcription a été refusé par le navigateur.' }); }
    else if (e.error === 'network') { wantSend = false; set({ send: false, error: 'La transcription n’est pas joignable (réseau).' }); }
  };
  r.onend = () => { rec = null; if (wantSend) window.setTimeout(startRec, 300); };   // le navigateur coupe de lui-même après un silence : on relance
  try { r.start(); rec = r; } catch { rec = null; }
}
function stopRec() { wantSend = false; const r = rec; rec = null; try { r?.stop(); } catch { /* déjà arrêtée */ } }

/** À appeler quand l'appel de groupe démarre. */
export function captionsAttach(conversationId: number) {
  wire(); convId = conversationId;
  if (!sweep) sweep = window.setInterval(() => { const t = Date.now(); if (state.lines.some((l) => t - l.at >= TTL_MS)) set({ lines: state.lines.filter((l) => t - l.at < TTL_MS) }); }, 1000);
}
/** À appeler à la fin de l'appel : tout est remis à zéro, la transcription de sa voix doit être choisie de nouveau à l'appel suivant. */
export function captionsDetach() {
  stopRec(); convId = null;
  if (sweep) { window.clearInterval(sweep); sweep = undefined; }
  set({ show: false, send: false, lines: [], error: '' });
}
export function setShowCaptions(v: boolean) { set({ show: v, error: '', lines: v ? state.lines : [] }); }
/** `muted` : micro coupé dans l'appel → on ne transcrit rien. */
export function setSendCaptions(v: boolean) { wantSend = v; set({ send: v, error: '' }); if (v) startRec(); else stopRec(); }
export function pauseCaptionsForMute(muted: boolean) { if (!state.send) return; if (muted) { const r = rec; rec = null; try { r?.stop(); } catch { /* */ } wantSend = false; } else { wantSend = true; startRec(); } }
