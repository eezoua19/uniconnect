// Teste la LOGIQUE du service worker (web/public/sw.js) dans un environnement simulé : faux caches, faux réseau.
// Ne prouve pas l'enregistrement dans un vrai navigateur (à vérifier manuellement) mais garantit les règles de cache.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SRC = fs.readFileSync(path.resolve(import.meta.dirname, '../../web/public/sw.js'), 'utf8');
const ORIGIN = 'http://uc.test';
const href = (r: any) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;

function makeWorker() {
  const net = { online: true, calls: [] as string[] };
  const store = new Map<string, Map<string, Response>>();
  const listeners: Record<string, (e: any) => void> = {};
  const caches = {
    open: async (n: string) => {
      if (!store.has(n)) store.set(n, new Map());
      const m = store.get(n)!;
      return { add: async (u: string) => { m.set(href(u), new Response('<html>coquille</html>')); }, put: async (r: any, res: Response) => { m.set(href(r), res); }, keys: async () => [...m.keys()].map((url) => ({ url })) };
    },
    match: async (r: any) => { for (const m of store.values()) if (m.has(href(r))) return m.get(href(r))!.clone(); return undefined; },
    keys: async () => [...store.keys()],
    delete: async (n: string) => store.delete(n),
  };
  const fetchFn = async (req: any) => { net.calls.push(href(req)); if (!net.online) throw new TypeError('réseau coupé'); return new Response(`réseau:${new URL(href(req)).pathname}`); };
  const self = { addEventListener: (t: string, fn: any) => { listeners[t] = fn; }, location: new URL(ORIGIN), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  vm.runInContext(SRC, vm.createContext({ self, caches, fetch: fetchFn, URL, Response, Promise }));

  const settle = async (p: Promise<any>) => { await p; await new Promise((r) => setTimeout(r, 5)); }; // laisse finir les écritures en cache « sans attendre »
  return {
    net, store,
    async install() { let p: any; listeners.install({ waitUntil: (x: any) => { p = x; } }); await settle(p); },
    async activate() { let p: any; listeners.activate({ waitUntil: (x: any) => { p = x; } }); await settle(p); },
    /** Retourne null si le worker n'intercepte pas la requête (le navigateur ira au réseau), sinon la réponse. */
    async request(url: string, init: { method?: string; mode?: string } = {}) {
      let responded: Promise<Response> | null = null;
      listeners.fetch({ request: { url: href(url), method: init.method ?? 'GET', mode: init.mode ?? 'no-cors' }, respondWith: (p: any) => { responded = Promise.resolve(p); } });
      if (!responded) return null;
      const res = await responded;
      await new Promise((r) => setTimeout(r, 5));
      return res;
    },
    allCachedUrls: () => [...store.values()].flatMap((m) => [...m.keys()]),
  };
}

describe('Service worker UniOffline — règles de cache', () => {
  test('à l’installation, la coquille de l’application est mise en cache', async () => {
    const w = makeWorker(); await w.install();
    assert.deepEqual(w.allCachedUrls(), [`${ORIGIN}/`]);
  });

  test('l’API et le temps réel ne sont JAMAIS interceptés, y compris en NAVIGATION (lien de téléchargement ouvert dans l’onglet)', async () => {
    const w = makeWorker(); await w.install();
    // Le mode « navigate » est le cas dangereux : sans exclusion, le contenu d'un fichier privé serait mis en cache à la place de la coquille.
    for (const mode of ['navigate', 'cors', 'no-cors']) {
      for (const u of ['/api/dashboard', '/api/files/12', '/api/files/12/preview', '/api/auth/me', '/api/auth/session', '/socket.io/?EIO=4']) {
        assert.equal(await w.request(u, { mode }), null, `intercepté (${mode}) : ${u}`);
      }
    }
    assert.deepEqual(w.allCachedUrls(), [`${ORIGIN}/`], 'une donnée autre que la coquille a été mise en cache');
  });

  test('ouvrir un fichier privé dans l’onglet n’écrase pas la coquille en cache', async () => {
    const w = makeWorker(); await w.install();
    await w.request('/api/files/12', { mode: 'navigate' });
    w.net.online = false;
    const shell = await w.request('/planning', { mode: 'navigate' });
    assert.match(await shell!.text(), /coquille/, 'la coquille a été remplacée par le contenu d’une réponse d’API');
  });

  test('les requêtes non-GET et les autres origines ne sont pas interceptées', async () => {
    const w = makeWorker(); await w.install();
    for (const [u, init] of [['/api/chat/conversations', { method: 'POST' }], ['/planning', { method: 'POST', mode: 'navigate' }], ['http://autre-origine.test/assets/x.js', {}], ['http://autre-origine.test/', { mode: 'navigate' }]] as const) {
      assert.equal(await w.request(u, init as any), null, `intercepté : ${u}`);
    }
  });

  test('les ressources /assets sont servies depuis le cache après la première visite (cache d’abord)', async () => {
    const w = makeWorker(); await w.install();
    const first = await w.request('/assets/index-abc123.js'); assert.equal(await first!.text(), 'réseau:/assets/index-abc123.js');
    const callsAfterFirst = w.net.calls.length;
    w.net.online = false;
    const second = await w.request('/assets/index-abc123.js'); assert.equal(await second!.text(), 'réseau:/assets/index-abc123.js', 'doit venir du cache, réseau coupé');
    assert.equal(w.net.calls.length, callsAfterFirst, 'une requête réseau inutile a été émise');
  });

  test('navigation : réseau d’abord quand il est disponible, et la coquille est rafraîchie', async () => {
    const w = makeWorker(); await w.install();
    const r = await w.request('/planning', { mode: 'navigate' });
    assert.equal(await r!.text(), 'réseau:/planning');
    const cached = await (await (w as any).store.get('shell-uc-v1').get(`${ORIGIN}/`)).clone().text();
    assert.equal(cached, 'réseau:/planning', 'la coquille en cache n’a pas été mise à jour');
  });

  test('navigation hors connexion : la coquille en cache est servie, pour toute route de l’application', async () => {
    const w = makeWorker(); await w.install(); w.net.online = false;
    for (const route of ['/', '/hors-ligne', '/planning', '/learn/cours/3']) {
      const r = await w.request(route, { mode: 'navigate' });
      assert.match(await r!.text(), /coquille/, route);
    }
  });

  test('sans cache ni réseau, la navigation échoue proprement (erreur réseau) au lieu d’afficher une page vide', async () => {
    const w = makeWorker(); w.net.online = false; // pas d'install : cache vide
    const r = await w.request('/planning', { mode: 'navigate' });
    assert.equal(r!.type, 'error');
  });

  test('l’activation purge les anciennes versions de la coquille sans toucher aux caches d’autres usages', async () => {
    const w = makeWorker();
    (w as any).store.set('shell-uc-v0', new Map()); (w as any).store.set('autre-cache', new Map());
    await w.install(); await w.activate();
    const names = [...(w as any).store.keys()].sort();
    assert.deepEqual(names, ['autre-cache', 'shell-uc-v1']);
  });

  test('un parcours complet ne laisse en cache que la coquille et les ressources /assets', async () => {
    const w = makeWorker(); await w.install();
    for (const [u, m] of [['/', 'navigate'], ['/assets/a.css', 'no-cors'], ['/assets/b.js', 'no-cors'], ['/api/dashboard', 'cors'], ['/api/notifications', 'cors'], ['/socket.io/x', 'cors'], ['/hors-ligne', 'navigate']] as const) await w.request(u, { mode: m });
    for (const url of w.allCachedUrls()) assert.match(new URL(url).pathname, /^(\/|\/assets\/[^/]+)$/, `entrée de cache inattendue : ${url}`);
  });
});
