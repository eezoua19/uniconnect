// Relais local entre le tunnel public et UniConnect : npm run demo:proxy   (écoute 4200, transmet à 4201)
//
// Pourquoi : le tunnel (localhost.run) termine le HTTPS mais n'indique pas au serveur que le visiteur est en HTTPS, et il laisse
// passer tels quels les en-têtes X-Forwarded-* envoyés par le visiteur (qui pourrait ainsi se faire passer pour une autre adresse IP).
// Ce relais :
//  - SUPPRIME tous les en-têtes X-Forwarded-* / Forwarded / X-Real-IP venus de l'extérieur, puis ajoute les siens
//    (X-Forwarded-Proto: https, X-Forwarded-Host: <nom public>) ; le serveur tourne avec TRUST_PROXY=1 et ne fait confiance qu'à lui ;
//  - transmet aussi les WebSockets (temps réel : messagerie, notifications) ;
//  - reste ouvert quand l'application redémarre (page « redémarrage » le temps qu'elle revienne) : le tunnel ne tombe pas et
//    l'adresse publique ne change pas.
import http from 'node:http';
import net from 'node:net';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const PORT = Number(arg('port', '4200'));
const TARGET = Number(arg('target', '4201'));
const DROP = (k) => k.startsWith('x-forwarded-') || k === 'forwarded' || k === 'x-real-ip';

/** En-têtes à transmettre (paires brutes, pour garder les doublons comme Cookie) sans ceux qu'un visiteur pourrait falsifier. */
function headerPairs(req) {
  const out = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) if (!DROP(req.rawHeaders[i].toLowerCase())) out.push([req.rawHeaders[i], req.rawHeaders[i + 1]]);
  const host = String(req.headers.host ?? '');
  // « https » pour l'adresse publique du tunnel ; « http » quand vous ouvrez vous-même http://localhost:4200 sur ce PC
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  out.push(['X-Forwarded-Proto', local ? 'http' : 'https'], ['X-Forwarded-Host', host]);
  return out;
}

const RESTART = '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="4"><title>UniConnect redémarre</title>'
  + '<body style="font-family:system-ui;display:grid;place-items:center;height:90vh;color:#0b1a2b"><p>UniConnect redémarre (nouvelle version)… la page se recharge toute seule.</p></body>';

const server = http.createServer((req, res) => {
  const p = http.request({ host: '127.0.0.1', port: TARGET, method: req.method, path: req.url, headers: headerPairs(req).flat(), setHost: false }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.rawHeaders);
    r.pipe(res);
  });
  p.on('error', () => { if (!res.headersSent) { res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '4' }); res.end(RESTART); } else res.destroy(); });
  req.pipe(p);
});

// WebSockets (Socket.IO) : on rejoue la requête d'ouverture nettoyée, puis on relie les deux connexions
server.on('upgrade', (req, socket, head) => {
  const up = net.connect(TARGET, '127.0.0.1', () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${headerPairs(req).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

server.listen(PORT, () => console.log(`[relais] http://localhost:${PORT} → UniConnect sur le port ${TARGET} (en-têtes X-Forwarded-* externes supprimés)`));
