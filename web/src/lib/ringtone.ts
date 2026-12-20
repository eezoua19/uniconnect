import { useSyncExternalStore } from 'react';

/**
 * Sonneries d'appel. Deux sources :
 *  - sonneries intégrées, fabriquées par le navigateur (WebAudio) à partir d'un NUMÉRO : n'importe quel entier donne une mélodie
 *    différente et toujours la même pour un numéro donné, donc une infinité de sonneries sans télécharger aucun fichier ;
 *  - un fichier audio choisi sur l'appareil (MP3, M4A, OGG, WAV, WebM… quelle que soit sa provenance), gardé sur l'appareil.
 * Le choix est propre à chaque appareil, puisque c'est lui qui sonne.
 */
export type Ringtone = { kind: 'builtin'; seed: number } | { kind: 'custom'; name: string };

const KEY = 'uc-ringtone';
export const PRESETS = ['Classique', 'Cristal', 'Marimba', 'Boîte à musique', 'Radar', 'Océan', 'Néon', 'Jazz', 'Zen', 'Horloge', 'Rétro', 'Aurore'];
export const toneName = (seed: number) => PRESETS[seed] ?? `Sonnerie n°${seed}`;
export const MAX_CUSTOM_MB = 10;

const subs = new Set<() => void>();
let current: Ringtone | null = null;
export function getRingtone(): Ringtone {
  if (current) return current;
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (r?.kind === 'builtin' && Number.isInteger(r.seed) && r.seed >= 0) return (current = { kind: 'builtin', seed: r.seed });
    if (r?.kind === 'custom' && typeof r.name === 'string') return (current = { kind: 'custom', name: r.name.slice(0, 120) });
  } catch { /* valeur illisible : sonnerie par défaut */ }
  return (current = { kind: 'builtin', seed: 0 });
}
export function setRingtone(r: Ringtone) {
  current = r;
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* stockage plein ou interdit */ }
  subs.forEach((f) => f());
}
export function useRingtone() { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getRingtone, getRingtone); }
export const ringtoneLabel = (r: Ringtone) => (r.kind === 'custom' ? `Mon fichier : ${r.name}` : toneName(r.seed));

// ── Fichier personnel (IndexedDB) ──
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const q = indexedDB.open('uc-ringtone', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('blobs');
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function idbOp<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction('blobs', mode).objectStore('blobs'));
    r.onsuccess = () => { db.close(); resolve(r.result); };
    r.onerror = () => { db.close(); reject(r.error); };
  });
}
const loadCustom = () => idbOp<Blob | undefined>('readonly', (s) => s.get('custom'));

const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm|weba|amr|3gp|mp4)$/i;
/** Vérifie que le navigateur sait lire ce fichier avant de l'adopter ; refuse ce qui n'est pas un son. */
export async function adoptCustomFile(file: File): Promise<void> {
  if (!(file.type.startsWith('audio/') || file.type.startsWith('video/') || AUDIO_EXT.test(file.name))) throw new Error('Choisissez un fichier audio (MP3, M4A, OGG, WAV…).');
  if (file.size > MAX_CUSTOM_MB * 1024 * 1024) throw new Error(`Fichier trop lourd (${MAX_CUSTOM_MB} Mo au maximum).`);
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const a = new Audio();
      const t = window.setTimeout(() => reject(new Error('Ce fichier ne se charge pas : essayez un autre format.')), 6000);
      a.preload = 'metadata';
      a.onloadedmetadata = () => { window.clearTimeout(t); resolve(); };
      a.onerror = () => { window.clearTimeout(t); reject(new Error('Ce fichier n’est pas un son que votre appareil sait lire.')); };
      a.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
  await idbOp('readwrite', (s) => s.put(file, 'custom'));
  setRingtone({ kind: 'custom', name: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Sonnerie' });
}
export async function removeCustomFile() {
  await idbOp('readwrite', (s) => s.delete('custom')).catch(() => {});
  if (getRingtone().kind === 'custom') setRingtone({ kind: 'builtin', seed: 0 });
}

// ── Sonneries intégrées : une mélodie par numéro ──
function rng(seed: number) {
  let a = (seed * 2654435761 + 97) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SCALES = [[0, 2, 4, 7, 9], [0, 3, 5, 7, 10], [0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 9, 10], [0, 2, 4, 6, 8, 10], [0, 3, 5, 6, 7, 10], [0, 1, 5, 7, 8]];
const WAVES: OscillatorType[] = ['sine', 'triangle', 'sine', 'square', 'sawtooth'];
export interface Note { f: number; at: number; len: number }
export interface Plan { wave: OscillatorType; gain: number; bell: boolean; notes: Note[]; period: number }
/** Mélodie d'un numéro de sonnerie (pure : même numéro, même mélodie). */
export function plan(seed: number): Plan {
  if (seed === 0) return { wave: 'sine', gain: 0.4, bell: true, notes: [{ f: 660, at: 0, len: 0.2 }, { f: 880, at: 0.24, len: 0.2 }, { f: 660, at: 0.6, len: 0.2 }, { f: 880, at: 0.84, len: 0.34 }], period: 2 };
  const r = rng(seed);
  const scale = SCALES[Math.floor(r() * SCALES.length)];
  const root = 196 * Math.pow(2, Math.floor(r() * 12) / 12);
  const wave = WAVES[Math.floor(r() * WAVES.length)];
  const count = 3 + Math.floor(r() * 5);
  const step = 0.11 + r() * 0.2;
  const notes: Note[] = [];
  let at = 0, deg = Math.floor(r() * scale.length);
  for (let i = 0; i < count; i++) {
    deg = Math.max(0, Math.min(scale.length * 2 - 1, deg + Math.floor(r() * 5) - 2));
    const semi = scale[deg % scale.length] + 12 * Math.floor(deg / scale.length);
    const len = step * (r() < 0.25 ? 2 : 1);
    notes.push({ f: root * Math.pow(2, semi / 12), at, len: len * 0.9 });
    at += len;
  }
  return { wave, gain: wave === 'square' || wave === 'sawtooth' ? 0.15 : 0.38, bell: r() > 0.5, notes, period: at + 0.9 + r() * 0.8 };
}

let unlockCtx: AudioContext | null = null;
/** Les navigateurs n'autorisent le son qu'après un geste : on prépare le contexte audio au premier toucher de la page. */
export function primeAudio() {
  if (typeof window === 'undefined' || unlockCtx) return;
  const go = () => { try { unlockCtx ??= new AudioContext(); unlockCtx.resume().catch(() => {}); } catch { /* pas d'audio */ } };
  window.addEventListener('pointerdown', go, { once: true });
  window.addEventListener('keydown', go, { once: true });
}
primeAudio();

/** Sortie « forte » : gain général puis compresseur (évite la distorsion quand plusieurs notes se superposent). */
function loud(ctx: AudioContext): AudioNode {
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 6;
  const master = ctx.createGain(); master.gain.value = 1.8;
  master.connect(comp).connect(ctx.destination);
  return master;
}

/**
 * Tonalité d'attente quand on appelle quelqu'un : un « tiiiin » franc (deux fréquences, comme un téléphone), un court silence, et on recommence.
 * Un premier « tin » part tout de suite pour confirmer que l'appel est lancé.
 */
export function playRingback(): () => void {
  let stopped = false, timer = 0, ctx: AudioContext | null = null;
  const stop = () => { stopped = true; window.clearInterval(timer); if (ctx && ctx !== unlockCtx) ctx.close().catch(() => {}); };
  try {
    ctx = unlockCtx ?? new AudioContext();
    ctx.resume().catch(() => {});
    const out = loud(ctx);
    const beep = () => {
      if (!ctx || stopped) return;
      const t0 = ctx.currentTime + 0.02, len = 1.3;
      for (const f of [440, 480]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.32, t0 + 0.04);
        g.gain.setValueAtTime(0.32, t0 + len - 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
        o.connect(g).connect(out); o.start(t0); o.stop(t0 + len + 0.05);
      }
    };
    beep(); timer = window.setInterval(beep, 3200);
  } catch { /* pas de son : l'écran d'appel reste visible */ }
  return stop;
}

/** Joue une sonnerie en boucle ; retourne la fonction qui l'arrête. */
export function playRingtone(r: Ringtone = getRingtone()): () => void {
  let stopped = false;
  let timer = 0;
  let audio: HTMLAudioElement | null = null;
  let url = '';
  let ctx: AudioContext | null = null;
  const stop = () => {
    stopped = true;
    window.clearInterval(timer);
    audio?.pause(); audio = null;
    if (url) URL.revokeObjectURL(url);
    if (ctx && ctx !== unlockCtx) ctx.close().catch(() => {});
    navigator.vibrate?.(0);
  };
  const builtin = (seed: number) => {
    try {
      ctx = unlockCtx ?? new AudioContext();
      ctx.resume().catch(() => {});   // refusé si la sonnerie est arrêtée aussitôt
      const p = plan(seed);
      const out = loud(ctx);   // un compresseur et un gain général : la sonnerie est forte sans saturer
      const bell = () => {
        if (!ctx || stopped) return;
        const t0 = ctx.currentTime + 0.02;
        for (const n of p.notes) {
          for (const [mult, vol] of p.bell ? [[1, 1], [2.01, 0.35]] as const : [[1, 1]] as const) {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = p.wave; o.frequency.value = n.f * mult;
            g.gain.setValueAtTime(0.0001, t0 + n.at);
            g.gain.exponentialRampToValueAtTime(p.gain * vol, t0 + n.at + 0.03);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.len);
            o.connect(g).connect(out); o.start(t0 + n.at); o.stop(t0 + n.at + n.len + 0.05);
          }
        }
        navigator.vibrate?.([200, 100, 200]);
      };
      bell(); timer = window.setInterval(bell, p.period * 1000);
    } catch { /* pas de son : l'appel reste visible */ }
  };
  if (r.kind === 'builtin') builtin(r.seed);
  else {
    loadCustom().then((blob) => {
      if (stopped) return;
      if (!blob) { builtin(0); return; }
      url = URL.createObjectURL(blob);
      audio = new Audio(url); audio.loop = true;
      audio.play().catch(() => { /* son refusé avant tout geste : silencieux */ });
      navigator.vibrate?.([200, 100, 200]); timer = window.setInterval(() => navigator.vibrate?.([200, 100, 200]), 2200);
    }).catch(() => { if (!stopped) builtin(0); });
  }
  return stop;
}
