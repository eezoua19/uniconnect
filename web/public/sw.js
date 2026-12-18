/* UniConnect — service worker (UniOffline)
 * Met en cache UNIQUEMENT la coquille statique de l'application (HTML + ressources /assets hachées) pour que l'interface
 * se charge sans réseau. Il ne met JAMAIS en cache /api ni /socket.io : aucune donnée privée n'est conservée ici.
 * Les données hors ligne (emploi du temps, favoris) sont gérées par l'application, effacées à la déconnexion. */
const CACHE = 'shell-uc-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-uc-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return; // réseau uniquement

  // Navigation : réseau d'abord (version à jour), coquille en cache si hors connexion
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); } return res; })
        .catch(() => caches.match('/').then((hit) => hit || Response.error())),
    );
    return;
  }

  // Ressources hachées (immuables) : cache d'abord
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});

// ───── Notifications push (Web Push) ─────
// Le serveur envoie un message CHIFFRÉ ; ce code l'affiche. Aucune donnée n'est mise en cache ici. Seuls les liens internes
// (commençant par « / ») sont suivis : un lien externe éventuel est ignoré.
const safeLink = (l) => (typeof l === 'string' && l.startsWith('/') && !l.startsWith('//') ? l : '/');

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : '' }; }
  const title = String(d.title || 'UniConnect').slice(0, 120);
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((wins) => {
    // UniConnect est affiché : l'appel sonne déjà dans la page, la notification reste discrète
    const ring = d.urgent === true && !wins.some((c) => c.visibilityState === 'visible');
    return self.registration.showNotification(title, {
      body: d.body ? String(d.body).slice(0, 200) : undefined,
      icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
      tag: d.tag ? String(d.tag).slice(0, 40) : undefined, renotify: !!d.tag,
      // appel entrant : la notification reste affichée jusqu'à un geste et fait vibrer
      requireInteraction: ring, ...(ring ? { vibrate: [400, 200, 400, 200, 400] } : d.urgent === true ? { silent: true } : {}),
      data: { link: safeLink(d.link) },
    });
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(safeLink(event.notification.data && event.notification.data.link), self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (wins) => {
    const w = wins.find((c) => new URL(c.url).origin === self.location.origin);
    if (w) { await w.focus(); if ('navigate' in w) return w.navigate(url); }
    return self.clients.openWindow(url);
  }));
});
