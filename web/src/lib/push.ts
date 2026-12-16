import { api } from './api';

/** Notifications push côté navigateur. L'abonnement est propre à cet appareil ; le serveur l'oublie à la déconnexion (appareil partagé). */
const FLAG = 'uc-push';
export type PushState = 'unsupported' | 'denied' | 'off' | 'on';

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** iPhone/iPad : le push n'existe que si l'application est installée sur l'écran d'accueil (iOS 16.4+). */
export const needsInstallOnIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) && !(navigator as any).standalone;

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const flag = (v?: boolean) => { try { if (v === undefined) return localStorage.getItem(FLAG) === 'on'; if (v) localStorage.setItem(FLAG, 'on'); else localStorage.removeItem(FLAG); } catch { /* stockage indisponible */ } return v ?? false; };

async function registration() { return navigator.serviceWorker.ready; }

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await (await registration()).pushManager.getSubscription();
  return sub && flag() ? 'on' : 'off';
}

/** À appeler depuis un clic : demande la permission, s'abonne et enregistre l'appareil sur le serveur. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error("Ce navigateur ne gère pas les notifications push.");
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error("Notifications refusées dans le navigateur : autorisez-les dans les réglages du site.");
  const reg = await registration();
  const { publicKey } = await api.get('/push/public-key');
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
  await api.post('/push/subscribe', { subscription: sub.toJSON() });
  flag(true);
}

export async function disablePush(): Promise<void> {
  flag(false);
  if (!pushSupported()) return;
  const sub = await (await registration()).pushManager.getSubscription();
  if (sub) { await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
}

/** Avant la déconnexion : le serveur oublie cet appareil (le prochain compte ne reçoit pas les notifications du précédent). */
export async function forgetDeviceOnServer(): Promise<void> {
  try {
    if (!pushSupported()) return;
    // Tout est borné dans le temps : certains navigateurs (WebKit) ne répondent jamais à getSubscription(), et la déconnexion ne doit pas rester bloquée.
    await Promise.race([
      (async () => {
        const sub = await (await registration()).pushManager.getSubscription();
        if (sub) await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
      })(),
      new Promise<never>((_, r) => setTimeout(r, 2000)),
    ]);
  } catch { /* sans service worker, rien à oublier */ } finally { flag(false); }   // l'activation est personnelle : le compte suivant sur cet appareil ne reçoit rien sans le demander
}

/** Après connexion : si l'utilisateur avait activé le push sur cet appareil, on ré-enregistre l'abonnement existant (silencieux, jamais de demande). */
export async function resyncPush(): Promise<void> {
  try {
    if (!pushSupported() || Notification.permission !== 'granted' || !flag()) return;
    const sub = await (await registration()).pushManager.getSubscription();
    if (sub) await api.post('/push/subscribe', { subscription: sub.toJSON() });
  } catch { /* non bloquant */ }
}
