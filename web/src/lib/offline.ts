import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api';
import { clearPending } from './offlineSubmit';

// ───── Détection de connexion ─────
export function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

// ───── Cache local du paquet hors-ligne (jamais de messages privés ni de données de sécurité) ─────
const BUNDLE_KEY = 'uc-offline-bundle';
const QUEUE_KEY = 'uc-offline-queue';

function read<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export interface Bundle { syncedAt: string; user: { id: number; name: string }; timetable?: any[]; savedResources?: any[]; announcements?: any[] }
export interface QueuedOp { client_op_id: string; type: 'goal.create' | 'goal.toggle' | 'favorite.set'; payload: Record<string, unknown>; at: string }

const listeners = new Set<() => void>();
const notifyAll = () => listeners.forEach((l) => l());
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };

export const getBundle = () => read<Bundle | null>(BUNDLE_KEY, null);
export const getQueue = () => read<QueuedOp[]>(QUEUE_KEY, []);

export function useOfflineState() {
  const snap = useSyncExternalStore(subscribe, () => `${localStorage.getItem(BUNDLE_KEY)?.length ?? 0}:${localStorage.getItem(QUEUE_KEY)?.length ?? 0}`);
  void snap;
  return { bundle: getBundle(), queue: getQueue() };
}

export async function syncBundle() {
  const b = await api.get<Bundle>('/offline/bundle');
  write(BUNDLE_KEY, b);
  notifyAll();
  return b;
}

export function enqueue(op: Omit<QueuedOp, 'client_op_id' | 'at'>) {
  const q = getQueue();
  q.push({ ...op, client_op_id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, at: new Date().toISOString() });
  write(QUEUE_KEY, q);
  notifyAll();
}

/** Rejoue la file d'attente ; les opérations en conflit ou rejetées restent visibles pour l'utilisateur. */
export async function flushQueue() {
  const q = getQueue();
  if (!q.length) return { results: [] as any[] };
  const r = await api.post('/offline/sync', { operations: q });
  const failed = r.results.filter((x: any) => x.status !== 'applied').map((x: any) => x.client_op_id);
  write(QUEUE_KEY, q.filter((op) => failed.includes(op.client_op_id)));
  notifyAll();
  return r;
}

/** Efface toutes les données locales (déconnexion, appareil partagé). */
export function wipeLocalData() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('uc-') && !['uc-theme', 'uc-display', 'uc-nav-closed', 'uc-consent', 'uc-mascot', 'uc-mascot-skin', 'uc-speech-rate'].includes(k)) localStorage.removeItem(k);
    if ('caches' in window) caches.keys().then((ks) => ks.filter((k) => k.startsWith('uc-')).forEach((k) => caches.delete(k)));
  } catch { /* stockage indisponible */ }
  void clearPending();
  notifyAll();
}

// Rejoue automatiquement au retour du réseau
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { flushQueue().catch(() => {}); });
}
