import * as webpush from 'web-push';
import { all, get, run, now } from '../db.ts';
import { config } from '../config.ts';
import { sealSecret, openSecret } from './security.ts';

/**
 * Web Push (VAPID). Les clés VAPID viennent de l'environnement (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) ou, à défaut, sont générées une
 * fois et conservées dans la table settings (clé privée chiffrée avec APP_SECRET). Le contenu envoyé est chiffré de bout en bout
 * (aes128gcm) : le service de push (Google, Mozilla, Apple…) ne lit pas le message.
 */
let keys: { publicKey: string; privateKey: string } | null = null;
export function vapidKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return (keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY });
  const pub = get<{ value: string }>("SELECT value FROM settings WHERE key = 'vapid_public'");
  const priv = get<{ value: string }>("SELECT value FROM settings WHERE key = 'vapid_private'");
  if (pub && priv) return (keys = { publicKey: pub.value, privateKey: openSecret(priv.value) });
  const k = webpush.generateVAPIDKeys();
  run("INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES ('vapid_public', ?, ?)", k.publicKey, now());
  run("INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES ('vapid_private', ?, ?)", sealSecret(k.privateKey), now());
  return (keys = k);
}
export function resetVapidCache() { keys = null; }

/** Services de push connus. L'adresse d'abonnement vient du navigateur de l'utilisateur : sans cette liste, on pourrait faire appeler n'importe quelle adresse interne au serveur (SSRF). */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /^android\.googleapis\.com$/];
export function endpointAllowed(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.length > 1000) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password) return false;
  if (config.push.extraHosts.includes(u.host)) return true;           // essais locaux uniquement (variable PUSH_EXTRA_HOSTS, vide par défaut)
  return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

export interface PushPayload { title: string; body?: string; link?: string; tag?: string; urgent?: boolean; ttl?: number }
const MAX_FAILURES = 5;

/** Envoie à tous les appareils de l'utilisateur ; supprime les abonnements expirés (404/410) et ceux qui échouent durablement. Ne lève jamais. */
export async function pushToUser(userId: number, p: PushPayload): Promise<{ sent: number; removed: number; failed: number }> {
  const subs = all<any>('SELECT * FROM push_subscriptions WHERE user_id = ?', userId);
  const out = { sent: 0, removed: 0, failed: 0 };
  if (!subs.length || !config.push.enabled) return out;
  const k = vapidKeys();
  const payload = JSON.stringify({ title: p.title.slice(0, 120), body: p.body?.slice(0, 200), link: p.link && p.link.startsWith('/') && !p.link.startsWith('//') ? p.link : '/', tag: p.tag, urgent: p.urgent === true });
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
        vapidDetails: { subject: config.push.subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: p.ttl ?? 86_400, urgency: p.urgent ? 'high' : 'normal', timeout: 10_000,
      });
      run('UPDATE push_subscriptions SET failures = 0, last_ok_at = ? WHERE id = ?', now(), s.id); out.sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { run('DELETE FROM push_subscriptions WHERE id = ?', s.id); out.removed++; return; }
      out.failed++; if (process.env.PUSH_DEBUG) console.warn('[push] échec', e?.statusCode, e?.message);
      if (s.failures + 1 >= MAX_FAILURES) { run('DELETE FROM push_subscriptions WHERE id = ?', s.id); out.removed++; } else run('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?', s.id);
    }
  }));
  return out;
}
