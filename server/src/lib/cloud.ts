// Stockage distant (« cloud ») pour les hébergeurs gratuits dont le disque s'efface à chaque redémarrage (Render free, Koyeb…).
//
// Le serveur continue d'utiliser SQLite et le dossier STORAGE_DIR sur son disque local, comme d'habitude. Ce module en garde
// une copie dans un compartiment compatible S3 (Supabase Storage, Cloudflare R2, Backblaze B2…) :
//   • au démarrage : la dernière copie de la base est téléchargée AVANT d'ouvrir SQLite (restoreDbFromCloud) ;
//   • en marche : la base est recopiée toutes les CLOUD_SYNC_SECONDS secondes si elle a changé, et à l'arrêt (SIGTERM) ;
//   • chaque fichier téléversé est envoyé aussitôt, puis rechargé à la demande s'il manque sur le disque (ensureLocalFile).
// Perte possible en cas d'arrêt brutal : l'activité depuis la dernière copie (2 minutes par défaut).
//
// Aucune dépendance : signature AWS « Signature Version 4 » faite à la main avec node:crypto, requêtes avec fetch.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { config } from '../config.ts';

const DB_KEY = 'base/uniconnect.db.gz';
const SAFE_NAME = /^[a-zA-Z0-9._-]+$/;

export function cloudEnabled() {
  const c = config.cloud;
  return !!(c.endpoint && c.bucket && c.accessKeyId && c.secretAccessKey);
}

// ── Client S3 minimal (style « chemin » : <endpoint>/<compartiment>/<clé>) ──

const sha256hex = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key: crypto.BinaryLike, data: string) => crypto.createHmac('sha256', key).update(data).digest();

function objectUrl(key: string) {
  const base = config.cloud.endpoint.replace(/\/+$/, '');
  const encoded = key.split('/').map(encodeURIComponent).join('/');
  return new URL(`${base}/${encodeURIComponent(config.cloud.bucket)}/${encoded}`);
}

/** En-têtes signés AWS SigV4 pour une requête sans paramètres de requête. Exporté pour les tests. */
export function signedHeaders(method: string, url: URL, body: Buffer, date = new Date()) {
  const { region, accessKeyId, secretAccessKey } = config.cloud;
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');   // AAAAMMJJTHHMMSSZ
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256hex(body);
  const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(headers).sort();
  const canonical = [method, url.pathname, '', ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(toSign).digest('hex');
  const { host: _host, ...rest } = headers;
  return { ...rest, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

async function s3(method: 'GET' | 'PUT' | 'DELETE', key: string, body?: Buffer, contentType = 'application/octet-stream') {
  const url = objectUrl(key);
  const payload = body ?? Buffer.alloc(0);
  const headers: Record<string, string> = signedHeaders(method, url, payload);
  if (method === 'PUT') headers['content-type'] = contentType;
  return fetch(url, { method, headers, body: method === 'PUT' ? new Uint8Array(payload) : undefined, signal: AbortSignal.timeout(60_000) });
}

async function fail(res: Response, what: string): Promise<never> {
  const text = (await res.text().catch(() => '')).slice(0, 300);
  throw new Error(`${what} : HTTP ${res.status} ${text}`);
}

export async function putObject(key: string, body: Buffer, contentType?: string) {
  const res = await s3('PUT', key, body, contentType);
  if (!res.ok) await fail(res, `envoi de ${key}`);
}

/** Renvoie le contenu, ou null si l'objet n'existe pas. Un compartiment introuvable ou un refus d'accès est une erreur. */
export async function getObject(key: string): Promise<Buffer | null> {
  const res = await s3('GET', key);
  if (res.ok) return Buffer.from(await res.arrayBuffer());
  const text = await res.text().catch(() => '');
  // « NoSuchKey » = pas encore de copie (premier démarrage). Tout le reste (NoSuchBucket, AccessDenied, 5xx…) doit arrêter le serveur.
  if (res.status === 404 && !/NoSuchBucket/i.test(text)) return null;
  throw new Error(`lecture de ${key} : HTTP ${res.status} ${text.slice(0, 300)}`);
}

export async function deleteObject(key: string) {
  const res = await s3('DELETE', key);
  if (!res.ok && res.status !== 404) await fail(res, `suppression de ${key}`);
}

// ── Base de données ──

/**
 * À appeler AVANT openDb(). Remplace le fichier local par la dernière copie distante.
 * Retourne 'restored' (copie chargée), 'absent' (aucune copie : premier démarrage) ou 'disabled' (stockage distant non configuré).
 * Lève une erreur si le stockage est configuré mais injoignable : démarrer sur une base vide écraserait ensuite la bonne copie.
 */
export async function restoreDbFromCloud(dbFile = config.dbPath): Promise<'restored' | 'absent' | 'disabled'> {
  if (!cloudEnabled()) return 'disabled';
  const gz = await getObject(DB_KEY);
  if (!gz) return 'absent';
  const data = zlib.gunzipSync(gz);
  if (data.toString('utf8', 0, 15) !== 'SQLite format 3') throw new Error('La copie distante de la base est illisible (pas un fichier SQLite)');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
  const tmp = `${dbFile}.download`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, dbFile);
  return 'restored';
}

type Db = { exec(sql: string): void; prepare(sql: string): { get(): unknown } };
let getDbRef: (() => Db) | undefined;
let lastChanges = -1;
let lastDaily = '';
let syncing: Promise<void> | undefined;

/** Envoie une copie cohérente de la base (VACUUM INTO) si elle a changé depuis la dernière copie. `force` : même sans changement. */
export async function snapshotDb(force = false) {
  if (!cloudEnabled() || !getDbRef) return false;
  const db = getDbRef();
  const changes = Number((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n);
  const today = new Date().toISOString().slice(0, 10);
  if (!force && changes === lastChanges && lastDaily === today) return false;
  const tmp = path.join(os.tmpdir(), `uniconnect-copie-${process.pid}-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const gz = zlib.gzipSync(fs.readFileSync(tmp), { level: 6 });
    await putObject(DB_KEY, gz, 'application/gzip');
    // Une copie par jour de la semaine (jour-1 … jour-7) : 7 jours d'historique si la copie courante est abîmée
    if (lastDaily !== today) {
      await putObject(`base/jour-${new Date().getUTCDay() || 7}.db.gz`, gz, 'application/gzip');
      lastDaily = today;
    }
    lastChanges = changes;
    return true;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ── Fichiers téléversés ──

const queue = new Map<string, 'put' | 'delete'>();
let draining: Promise<void> | undefined;

const fileKey = (storedName: string) => `fichiers/${storedName}`;

/** Programme l'envoi d'un fichier qui vient d'être enregistré dans STORAGE_DIR. */
export function queueFileUpload(storedName: string) {
  if (!cloudEnabled() || !SAFE_NAME.test(storedName)) return;
  queue.set(storedName, 'put');
  void drainQueue();
}

/** Programme la suppression distante d'un fichier effacé localement. */
export function queueFileDelete(storedName: string) {
  if (!cloudEnabled() || !SAFE_NAME.test(storedName)) return;
  queue.set(storedName, 'delete');
  void drainQueue();
}

async function drainQueue(): Promise<void> {
  if (draining) return draining;
  draining = (async () => {
    let failures = 0;
    while (queue.size && failures < 5) {
      const [name, op] = queue.entries().next().value as [string, 'put' | 'delete'];
      try {
        if (op === 'put') {
          const full = path.join(config.storageDir, name);
          if (fs.existsSync(full)) await putObject(fileKey(name), fs.readFileSync(full));
        } else {
          await deleteObject(fileKey(name));
        }
        if (queue.get(name) === op) queue.delete(name);
        failures = 0;
      } catch (e: any) {
        failures++;
        console.error(`[cloud] ${op === 'put' ? 'envoi' : 'suppression'} de ${name} impossible (essai ${failures}) : ${e?.message}`);
        await new Promise((r) => setTimeout(r, 1000 * 2 ** failures).unref?.());
      }
    }
  })().finally(() => { draining = undefined; });
  return draining;
}

/** Nombre d'opérations de fichiers encore en attente (supervision, tests). */
export function pendingFileOps() {
  return queue.size;
}

/** Garantit que le fichier est sur le disque local (le recharge depuis le stockage distant si besoin). Renvoie son chemin. */
export async function ensureLocalFile(storedName: string) {
  const full = path.join(config.storageDir, storedName);
  if (fs.existsSync(full) || !cloudEnabled() || !SAFE_NAME.test(storedName)) return full;
  const data = await getObject(fileKey(storedName));
  if (data) {
    fs.mkdirSync(config.storageDir, { recursive: true });
    const tmp = `${full}.download`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, full);
  }
  return full;
}

// ── Synchronisation périodique ──

let timer: NodeJS.Timeout | undefined;

export function startCloudSync(getDb: () => Db, everySeconds = config.cloud.syncSeconds) {
  getDbRef = getDb;
  if (!cloudEnabled()) return;
  stopCloudSync();
  timer = setInterval(() => { void syncNow(); }, Math.max(15, everySeconds) * 1000);
  timer.unref?.();
}

async function syncNow(force = false) {
  if (syncing) return syncing;
  syncing = (async () => {
    try { await snapshotDb(force); } catch (e: any) { console.error('[cloud] copie de la base impossible :', e?.message); }
    if (queue.size) await drainQueue();
  })().finally(() => { syncing = undefined; });
  return syncing;
}

export function stopCloudSync() {
  if (timer) clearInterval(timer);
  timer = undefined;
}

/** À l'arrêt : dernière copie de la base et envoi des fichiers en attente. */
export async function flushCloud() {
  stopCloudSync();
  if (!cloudEnabled() || !getDbRef) return;
  if (syncing) await syncing;
  await syncNow();
}
