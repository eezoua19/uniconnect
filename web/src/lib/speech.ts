import { useEffect, useSyncExternalStore } from 'react';

/**
 * Lecture à voix haute (synthèse vocale du navigateur). Tout se passe sur l'appareil : le texte n'est envoyé à aucun serveur d'UniConnect.
 * Une seule lecture à la fois ; on découpe le texte par phrases car certains navigateurs coupent les longs énoncés.
 */
const RATE_KEY = 'uc-speech-rate';
export const RATES = { slow: 0.8, normal: 1, fast: 1.25 } as const;
export type RateName = keyof typeof RATES;

export const speechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

export function getRate(): RateName {
  try { const v = localStorage.getItem(RATE_KEY); if (v === 'slow' || v === 'fast') return v; } catch { /* stockage indisponible */ }
  return 'normal';
}
export function setRate(r: RateName) { try { localStorage.setItem(RATE_KEY, r); } catch { /* réglage pour cette session seulement */ } }

/** Découpe en morceaux de 200 caractères au plus, aux fins de phrases quand c'est possible. */
export function chunks(text: string, max = 200): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out: string[] = [];
  let cur = '';
  for (const s of clean.match(/[^.!?;:\n]+[.!?;:]?\s*/g) ?? [clean]) {
    if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = ''; }
    if (s.length > max) { for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max).trim()); } else cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Voix française de l'appareil, de préférence une voix locale (qui ne passe pas par un service en ligne). */
function frenchVoice(): SpeechSynthesisVoice | undefined {
  const vs = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('fr'));
  return vs.find((v) => v.localService) ?? vs[0];
}

let current: string | null = null;
const listeners = new Set<() => void>();
const set = (v: string | null) => { current = v; listeners.forEach((l) => l()); };

export function stopSpeech() {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
  set(null);
}

/** Lit `text` ; `id` identifie la lecture (le bouton qui l'a lancée). Relancer le même `id` l'arrête. */
export function toggleSpeech(id: string, text: string) {
  if (!speechSupported()) return;
  if (current === id) { stopSpeech(); return; }
  window.speechSynthesis.cancel();
  const parts = chunks(text);
  if (!parts.length) return;
  set(id);
  const voice = frenchVoice();
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.lang = 'fr-FR'; u.rate = RATES[getRate()];
    if (voice) u.voice = voice;
    const last = i === parts.length - 1;
    u.onend = () => { if (last && current === id) set(null); };
    u.onerror = () => { if (current === id) set(null); };
    window.speechSynthesis.speak(u);
  });
}

/** Identifiant de la lecture en cours (ou null). */
export function useSpeaking(): string | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current, () => null);
}

/** Coupe la lecture quand le composant disparaît (changement de page). */
export function useStopSpeechOnLeave() {
  useEffect(() => () => { if (current) stopSpeech(); }, []);
}
