import { useSyncExternalStore } from 'react';

/** Un fichier à ouvrir dans l'application (visionneuse) ; le reste est lu depuis le serveur. */
export interface ViewedFile { id: number; name: string; mime?: string | null; size?: number | null; /** Si fourni, une copie annotée peut être jointe à la conversation d'où l'on vient. */ share?: (file: File) => void }

let shown: ViewedFile | null = null;
const subs = new Set<() => void>();
const put = (f: ViewedFile | null) => { shown = f; subs.forEach((s) => s()); };
export const openFile = (f: ViewedFile) => put(f);
export const closeFile = () => put(null);
export const useViewedFile = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => shown, () => shown);

/** Pour un lien de téléchargement existant : un clic ordinaire ouvre la visionneuse, un clic avec Ctrl, Cmd ou Maj (ou un clic droit) garde le téléchargement. */
export const viewClick = (f: ViewedFile) => (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; preventDefault: () => void; stopPropagation: () => void }) => {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault(); e.stopPropagation(); openFile(f);
};
