import { useSyncExternalStore } from 'react';
import { ApiError, api } from './api';

/**
 * File d'envoi des devoirs : un travail validé sans réseau reste sur l'appareil (IndexedDB) et part tout seul au retour de la connexion.
 *  - le fichier est envoyé d'abord, puis le dépôt, avec l'heure de l'appareil au moment de la validation (voir server/src/lib/offlineDeposit.ts) ;
 *  - une réponse du serveur qui refuse (échéance dépassée, devoir corrigé…) NE supprime rien : le travail reste là avec la raison, pour pouvoir l'enregistrer ailleurs ;
 *  - tout est effacé à la déconnexion (wipeLocalData). Taille limitée à 20 Mo par fichier.
 */
export interface PendingSubmission { id: string; assignmentId: number; title: string; file: File; comment: string; at: string; error?: string }
export const MAX_QUEUED_BYTES = 20 * 1024 * 1024;
const DB = 'uc-offline-submissions', STORE = 'pending';

const supported = () => typeof indexedDB !== 'undefined';
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => { const req = fn(db.transaction(STORE, mode).objectStore(STORE)); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  } finally { db.close(); }
}

let cache: PendingSubmission[] = [];
const subs = new Set<() => void>();
const set = (l: PendingSubmission[]) => { cache = l; subs.forEach((f) => f()); };
export const usePendingSubmissions = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => cache, () => cache);

export async function loadPending() {
  if (!supported()) return;
  try { set((await tx<PendingSubmission[]>('readonly', (s) => s.getAll())).sort((a, b) => a.at.localeCompare(b.at))); } catch { /* stockage indisponible */ }
}

export const queueingSupported = supported;

/** Garde le travail sur l'appareil. Renvoie un message si c'est impossible (fichier trop gros, stockage refusé). */
export async function queueSubmission(assignmentId: number, title: string, file: File, comment: string): Promise<string | null> {
  if (!supported()) return 'Ce navigateur ne peut pas garder le travail hors connexion : réessayez quand le réseau est revenu.';
  if (file.size > MAX_QUEUED_BYTES) return 'Fichier trop volumineux pour être gardé hors connexion (20 Mo au plus). Réessayez avec le réseau.';
  const item: PendingSubmission = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, assignmentId, title, file, comment, at: new Date().toISOString() };
  try { await tx('readwrite', (s) => s.put(item)); } catch { return 'Le stockage de l’appareil est plein ou refusé : le travail n’a pas pu être gardé.'; }
  await loadPending();
  askBackgroundSync();
  return null;
}

export async function removePending(id: string) { try { await tx('readwrite', (s) => s.delete(id)); } catch { /* déjà supprimé */ } await loadPending(); }

/** Demande au navigateur de renvoyer le travail dès que le réseau revient, même application fermée (Chrome/Edge Android ; sinon, au prochain passage dans l'application). */
function askBackgroundSync() {
  try {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.ready.then((r) => (r as any).sync?.register('uc-flush-submissions')).catch(() => { /* non pris en charge */ });
  } catch { /* non pris en charge */ }
}

let flushing = false;
/** Envoie ce qui attend. S'arrête au premier problème de réseau ; garde (avec la raison) ce que le serveur refuse. */
export async function flushPending(): Promise<{ sent: number; kept: number }> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks) {
    const r = await locks.request('uc-flush', { ifAvailable: true }, (lock) => (lock ? flushNow() : null));   // l'arrière-plan envoie déjà : on n'envoie pas deux fois
    if (r) return r;
    await loadPending();
    return { sent: 0, kept: cache.length };
  }
  return flushNow();
}
async function flushNow(): Promise<{ sent: number; kept: number }> {
  if (flushing || !supported() || (typeof navigator !== 'undefined' && !navigator.onLine)) return { sent: 0, kept: cache.length };
  flushing = true;
  let sent = 0;
  try {
    await loadPending();
    for (const p of [...cache]) {
      try {
        const up = await api.upload(p.file, 'submission');
        await api.post(`/learn/assignments/${p.assignmentId}/submit`, { file_id: up.id, comment: p.comment || undefined, offline_at: p.at });
        await tx('readwrite', (s) => s.delete(p.id)); sent++;
        window.dispatchEvent(new CustomEvent('uc:submitted'));
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status === 401) { await markError(p, 'Reconnectez-vous pour envoyer ce travail.'); break; }
          await markError(p, e.message);   // refusé par le serveur : on garde, avec la raison
        } else break;   // pas de réseau : on réessaiera
      }
    }
  } finally { flushing = false; }
  await loadPending();
  return { sent, kept: cache.length };
}
async function markError(p: PendingSubmission, error: string) { try { await tx('readwrite', (s) => s.put({ ...p, error })); } catch { /* ignoré */ } }

export async function clearPending() {
  set([]);
  if (!supported()) return;
  try { await new Promise<void>((res) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = () => res(); }); } catch { /* ignoré */ }
}

if (typeof window !== 'undefined') {
  // le service worker a envoyé des travaux pendant que l'application était fermée ou en arrière-plan
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'uc:submitted') { void loadPending(); window.dispatchEvent(new CustomEvent('uc:submitted')); } });
  window.addEventListener('online', () => { void flushPending(); });
  void loadPending().then(() => { if (cache.length && navigator.onLine) void flushPending(); });
}
