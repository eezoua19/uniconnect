import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { config } from '../config.ts';
import { get, run, now } from '../db.ts';

/**
 * Aperçu des liens : titre et description de la page citée dans un message.
 * C'est le serveur qui lit la page (l'adresse IP des membres n'est pas révélée au site) ; il ne doit donc jamais pouvoir être
 * dirigé vers le réseau interne : adresses publiques seulement, vérifiées au moment même de la connexion et à chaque redirection.
 */
const MAX_BYTES = 300_000, TIMEOUT_MS = 6000, MAX_REDIRECTS = 3, FRESH_DAYS = 7, MAX_PARALLEL = 4;

const privateNet = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) privateNet.addSubnet(a, p, 'ipv4');

/** Adresse Internet publique ? En IPv6, seul 2000::/3 l'est, hors plages qui encapsulent une adresse IPv4 (6to4, Teredo) ou réservées. */
export function isPublicIp(ip: string) {
  const v = net.isIP(ip);
  if (v === 4) return !privateNet.check(ip, 'ipv4');
  if (v !== 6) return false;
  const [a, b] = ip.split(':');
  const first = parseInt(a || '0', 16), second = parseInt(b || '0', 16);
  if (first < 0x2000 || first > 0x3fff) return false;
  return first !== 0x2002 && !(first === 0x2001 && (second < 0x200 || second === 0xdb8));
}

export function firstLink(text: string | null | undefined) {
  const m = /\bhttps?:\/\/[^\s<>"'`]+/i.exec(text ?? '');
  if (!m) return null;
  try {
    const u = new URL(m[0].replace(/[.,;:!?)\]}»’]+$/, ''));
    if (u.username || u.password || u.href.length > 1000) return null;
    u.hash = '';
    return u.href;
  } catch { return null; }
}

const ENT: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ecirc: 'ê',
  rsquo: '’', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—',
};
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? all;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
});
const HIDDEN = /[\s\p{Cc}\p{Cf}]+/gu;   // espaces, caractères de contrôle et marques invisibles (dont celles qui inversent le sens du texte)
const clean = (s: string | undefined, max: number) => {
  const t = decode(s ?? '').replace(HIDDEN, ' ').trim();
  return t ? (t.length > max ? `${t.slice(0, max - 1)}…` : t) : null;
};

export function parsePage(html: string) {
  const meta: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<meta\b(?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'>]){0,600}>/gi)) {
    const at = (n: string) => { const m = new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag); return m ? m[1] ?? m[2] ?? m[3] : undefined; };
    const k = (at('property') ?? at('name'))?.toLowerCase(), v = at('content');
    if (k && v && !(k in meta)) meta[k] = v;
  }
  const title = /<title\b[^>]{0,500}>([^<]{0,1000})/i.exec(html)?.[1];
  return { title: clean(meta['og:title'] ?? title, 140), description: clean(meta['og:description'] ?? meta.description, 220) };
}

function request(url: URL): Promise<{ redirect?: string; html?: string }> {
  return new Promise((resolve, reject) => {
    const open = config.linkPreviews.allowPrivate;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return reject(new Error('protocole'));
    if (!open && url.port) return reject(new Error('port'));   // ports standard seulement
    if (!open && net.isIP(host) && !isPublicIp(host)) return reject(new Error('adresse interne'));
    // La résolution du nom est vérifiée ici même : c'est cette adresse, et aucune autre, qui sert à la connexion
    const lookup = (name: string, opts: any, cb: any) => dns.lookup(name, { ...opts, all: true }, (err, res) => {
      if (err) return cb(err);
      const list = res as unknown as dns.LookupAddress[];
      if (!list.length || (!open && list.some((a) => !isPublicIp(a.address)))) return cb(new Error('adresse interne'));
      return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
    });
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: lookup as any, agent: false, signal: AbortSignal.timeout(TIMEOUT_MS), maxHeaderSize: 16_384,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)', accept: 'text/html', 'accept-language': 'fr,en;q=0.7', 'accept-encoding': 'identity' },
    }, (res) => {
      res.on('error', reject);
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) { resolve({ redirect: res.headers.location }); res.destroy(); return; }
      const type = String(res.headers['content-type'] ?? '');
      if (code !== 200 || !/^(text\/html|application\/xhtml)/i.test(type)) { resolve({}); res.destroy(); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      const finish = () => {
        const buf = Buffer.concat(chunks);
        const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8';
        let html: string;
        try { html = new TextDecoder(charset).decode(buf); } catch { html = buf.toString('utf8'); }
        resolve({ html });
      };
      res.on('data', (c: Buffer) => { chunks.push(c); size += c.length; if (size > MAX_BYTES) { finish(); res.destroy(); } });
      res.on('end', finish);
    });
    req.on('error', reject);
  });
}

const NONE = { title: null, description: null };
async function read(link: string): Promise<{ title: string | null; description: string | null }> {
  let url = new URL(link);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await request(url);
    if (!r.redirect) return r.html ? parsePage(r.html) : NONE;
    url = new URL(r.redirect, url);
  }
  return NONE;
}

const running = new Map<string, Promise<boolean>>();
/** Prépare l'aperçu d'un lien ; vrai s'il y a quelque chose de nouveau à afficher. Ne lève jamais d'erreur. */
export function ensurePreview(url: string | null): Promise<boolean> {
  if (!url || !config.linkPreviews.enabled) return Promise.resolve(false);
  const known = get<any>('SELECT fetched_at FROM link_previews WHERE url = ?', url);
  if (known && Date.now() - Date.parse(known.fetched_at) < FRESH_DAYS * 86400_000) return Promise.resolve(false);   // déjà joint au message
  const cur = running.get(url);
  if (cur) return cur;
  if (running.size >= MAX_PARALLEL) return Promise.resolve(false);
  const job = read(url).catch(() => NONE).then((p) => {
    run(`INSERT INTO link_previews(url, title, description, fetched_at) VALUES (?,?,?,?)
         ON CONFLICT(url) DO UPDATE SET title = excluded.title, description = excluded.description, fetched_at = excluded.fetched_at`,
    url, p.title, p.title ? p.description : null, now());
    return !!p.title;
  }).catch(() => false).finally(() => { running.delete(url); });
  running.set(url, job);
  return job;
}

/** Oublie les pages lues il y a plus de 30 jours et qui ne sont plus citées nulle part. */
export function purgePreviews(nowMs = Date.now()) {
  return run('DELETE FROM link_previews WHERE fetched_at < ? AND url NOT IN (SELECT link_url FROM messages WHERE link_url IS NOT NULL)', new Date(nowMs - 30 * 86400_000).toISOString()).changes;
}
