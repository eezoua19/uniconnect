import { useCallback, useEffect, useRef, useState } from 'react';

export interface OutItem { key: string; file: File; url?: string; progress: number; state: 'ready' | 'sending' | 'error'; error?: string }
export const MAX_OUT = 10;
let counter = 0;

/**
 * Fichiers choisis avec le trombone, en attente d'envoi : on les vérifie, on en retire, puis on les envoie l'un après l'autre
 * avec une progression par fichier et la possibilité d'annuler. Un fichier refusé reste dans la liste avec son message, les autres partent.
 */
export function useOutbox(upload: (file: File, onProgress: (f: number) => void, signal: AbortSignal, first: boolean) => Promise<void>) {
  const [items, setItems] = useState<OutItem[]>([]);
  const ref = useRef<OutItem[]>([]);
  const ctl = useRef(new Map<string, AbortController>());
  const running = useRef(false);
  const stop = useRef(false);
  const set = useCallback((next: OutItem[]) => { ref.current = next; setItems(next); }, []);
  const patch = useCallback((key: string, p: Partial<OutItem>) => set(ref.current.map((i) => (i.key === key ? { ...i, ...p } : i))), [set]);
  const drop = (key: string) => { const it = ref.current.find((i) => i.key === key); if (it?.url) URL.revokeObjectURL(it.url); ctl.current.get(key)?.abort(); ctl.current.delete(key); set(ref.current.filter((i) => i.key !== key)); };

  const add = useCallback((files: File[]) => {
    const room = MAX_OUT - ref.current.length;
    const fresh = files.slice(0, Math.max(0, room)).map((file): OutItem => ({ key: `o${++counter}`, file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined, progress: 0, state: 'ready' }));
    set([...ref.current, ...fresh]);
    return { added: fresh.length, skipped: files.length - fresh.length };
  }, [set]);

  const clear = useCallback(() => { stop.current = true; ctl.current.forEach((c) => c.abort()); ctl.current.clear(); ref.current.forEach((i) => i.url && URL.revokeObjectURL(i.url)); set([]); }, [set]);

  const sendAll = useCallback(async () => {
    if (running.current) return;
    running.current = true; stop.current = false;
    let first = true;
    try {
      for (const it of [...ref.current]) {
        if (stop.current) break;
        if (!ref.current.some((i) => i.key === it.key)) continue;   // retiré entre-temps
        const c = new AbortController(); ctl.current.set(it.key, c);
        patch(it.key, { state: 'sending', progress: 0, error: undefined });
        try {
          await upload(it.file, (f) => patch(it.key, { progress: f }), c.signal, first);
          first = false;
          const done = ref.current.find((i) => i.key === it.key); if (done?.url) URL.revokeObjectURL(done.url);
          set(ref.current.filter((i) => i.key !== it.key));
        } catch (e: any) {
          if (!ref.current.some((i) => i.key === it.key)) continue;   // annulé par l'utilisateur : déjà retiré
          patch(it.key, { state: 'error', error: e?.message ?? 'L’envoi a échoué' });
        } finally { ctl.current.delete(it.key); }
      }
    } finally { running.current = false; }
  }, [upload, patch, set]);

  useEffect(() => () => { ctl.current.forEach((c) => c.abort()); ref.current.forEach((i) => i.url && URL.revokeObjectURL(i.url)); }, []);
  return { items, add, remove: drop, clear, sendAll, busy: items.some((i) => i.state === 'sending') };
}
