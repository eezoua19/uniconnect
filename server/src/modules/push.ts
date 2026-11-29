import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { get, run } from '../db.ts';
import { config } from '../config.ts';
import { requireAuth } from '../lib/auth.ts';
import { parse, HttpError } from '../lib/http.ts';
import { vapidKeys, endpointAllowed, pushToUser } from '../lib/push.ts';

export const router = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: config.env === 'test' ? 1000 : 30, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Trop de requêtes, patientez un instant.' } } });
const MAX_DEVICES = 10;

router.get('/public-key', requireAuth, (_req, res) => {
  if (!config.push.enabled) throw new HttpError(503, 'Les notifications push sont désactivées sur ce serveur.', 'push_disabled');
  res.json({ publicKey: vapidKeys().publicKey });
});

router.get('/status', requireAuth, (req, res) => {
  res.json({ enabled: config.push.enabled, devices: get<any>('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', req.user!.id).n });
});

const sub = z.object({ endpoint: z.string().max(1000), keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(8).max(100) }) });
router.post('/subscribe', requireAuth, limiter, (req, res) => {
  if (!config.push.enabled) throw new HttpError(503, 'Les notifications push sont désactivées sur ce serveur.', 'push_disabled');
  const b = parse(z.object({ subscription: sub }), req.body).subscription;
  if (!endpointAllowed(b.endpoint)) throw new HttpError(422, "Cette adresse d'abonnement n'est pas celle d'un service de notification reconnu.", 'endpoint_refused');
  const u = req.user!;
  const existing = get<any>('SELECT user_id FROM push_subscriptions WHERE endpoint = ?', b.endpoint);
  if (!existing && get<any>('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', u.id).n >= MAX_DEVICES) throw new HttpError(409, `Limite de ${MAX_DEVICES} appareils atteinte : désactivez-en un d'abord.`, 'too_many_devices');
  // un appareil partagé change de propriétaire à la connexion suivante : l'abonnement suit toujours le dernier compte qui l'a demandé
  run(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, user_agent) VALUES (?,?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, failures = 0`,
    u.id, b.endpoint, b.keys.p256dh, b.keys.auth, String(req.get('user-agent') ?? '').slice(0, 200));
  res.status(201).json({ ok: true });
});

router.post('/unsubscribe', requireAuth, (req, res) => {
  const b = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
  run('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', b.endpoint, req.user!.id);
  res.json({ ok: true });
});

/** Envoie une notification d'essai à SES propres appareils : permet de vérifier que tout fonctionne. */
router.post('/test', requireAuth, limiter, async (req, res) => {
  if (!config.push.enabled) throw new HttpError(503, 'Les notifications push sont désactivées sur ce serveur.', 'push_disabled');
  const r = await pushToUser(req.user!.id, { title: 'UniConnect', body: 'Les notifications fonctionnent sur cet appareil.', link: '/profil', tag: 'test' });
  res.json(r);
});

