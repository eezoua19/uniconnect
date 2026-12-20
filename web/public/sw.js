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
      ...(ring ? { actions: [{ action: 'open', title: 'Répondre' }] } : {}),
      data: { link: safeLink(d.link) },
    });
  }));
});

// ───── Renvoi des devoirs en arrière-plan (Background Sync : Chrome et Edge sur Android) ─────
// Un travail validé sans réseau attend dans IndexedDB (voir web/src/lib/offlineSubmit.ts). Quand le réseau revient, le navigateur
// réveille ce code même si l'application est fermée. Un verrou (Web Locks) évite d'envoyer deux fois si la page le fait au même moment.
const SUB_DB = 'uc-offline-submissions', SUB_STORE = 'pending';
const idbOpen = () => new Promise((res, rej) => { const r = indexedDB.open(SUB_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(SUB_STORE, { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idbDo = (db, mode, fn) => new Promise((res, rej) => { const q = fn(db.transaction(SUB_STORE, mode).objectStore(SUB_STORE)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });

async function flushSubmissions() {
  const db = await idbOpen();
  const titles = [];
  try {
    const items = (await idbDo(db, 'readonly', (s) => s.getAll())).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    for (const p of items) {
      if (p.error) continue;   // refusé auparavant : à revoir dans l'application, on ne le renvoie pas en boucle
      let res;
      try {
        const fd = new FormData(); fd.append('scope', 'submission'); fd.append('file', p.file, p.file.name);
        const up = await fetch('/api/files', { method: 'POST', body: fd, credentials: 'same-origin' });
        if (up.ok) {
          const f = await up.json();
          res = await fetch('/api/learn/assignments/' + encodeURIComponent(p.assignmentId) + '/submit', {
            method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ file_id: f.id, comment: p.comment || undefined, offline_at: p.at }),
          });
        } else res = up;
      } catch { throw new Error('réseau indisponible'); }   // le navigateur réessaiera plus tard
      if (res.ok) { await idbDo(db, 'readwrite', (s) => s.delete(p.id)); titles.push(String(p.title || 'Devoir')); continue; }
      const body = await res.json().catch(() => null);
      const msg = res.status === 401 ? 'Reconnectez-vous pour envoyer ce travail.' : (body && body.error && body.error.message) || 'Envoi refusé';
      await idbDo(db, 'readwrite', (s) => s.put({ ...p, error: msg }));
    }
  } finally { db.close(); }
  if (titles.length) {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    wins.forEach((c) => c.postMessage({ type: 'uc:submitted' }));
    if (!wins.some((c) => c.visibilityState === 'visible')) {
      await self.registration.showNotification(titles.length === 1 ? 'Devoir envoyé' : titles.length + ' devoirs envoyés', {
        body: titles.join(', ').slice(0, 200), icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'submitted', data: { link: '/learn/devoirs' },
      });
    }
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag !== 'uc-flush-submissions') return;
  event.waitUntil(
    self.navigator.locks
      ? self.navigator.locks.request('uc-flush', { ifAvailable: true }, (lock) => (lock ? flushSubmissions() : undefined))
      : flushSubmissions(),
  );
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
