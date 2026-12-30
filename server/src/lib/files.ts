import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config.ts';
import { all, get, run } from '../db.ts';
import type { AuthUser } from './auth.ts';
import { badRequest, forbidden, notFound, HttpError } from './http.ts';
import { ensureLocalFile, queueFileUpload, queueFileDelete } from './cloud.ts';

fs.mkdirSync(config.storageDir, { recursive: true });

// Types autorisés : extension → { mime, signature (octets de tête) }
const PDF = [0x25, 0x50, 0x44, 0x46];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const ALLOWED: Record<string, { mime: string; sig?: number[][] }> = {
  pdf: { mime: 'application/pdf', sig: [PDF] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sig: [ZIP] },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', sig: [ZIP] },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sig: [ZIP] },
  doc: { mime: 'application/msword', sig: [OLE] },
  ppt: { mime: 'application/vnd.ms-powerpoint', sig: [OLE] },
  zip: { mime: 'application/zip', sig: [ZIP] },
  png: { mime: 'image/png', sig: [[0x89, 0x50, 0x4e, 0x47]] },
  jpg: { mime: 'image/jpeg', sig: [[0xff, 0xd8, 0xff]] },
  jpeg: { mime: 'image/jpeg', sig: [[0xff, 0xd8, 0xff]] },
  webp: { mime: 'image/webp', sig: [[0x52, 0x49, 0x46, 0x46]] },   // « RIFF », complété par « WEBP » aux octets 8 à 11 (voir registerUpload)
  txt: { mime: 'text/plain' },
  csv: { mime: 'text/csv' },
  rtf: { mime: 'application/rtf', sig: [[0x7b, 0x5c, 0x72, 0x74, 0x66]] },   // « {\\rtf »
  odt: { mime: 'application/vnd.oasis.opendocument.text', sig: [ZIP] },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', sig: [ZIP] },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', sig: [ZIP] },
  mp4: { mime: 'video/mp4' },   // « ftyp » aux octets 4 à 7 (voir registerUpload) ; messagerie seulement
  md: { mime: 'text/markdown' },
  // Notes vocales de la messagerie (enregistrées par le navigateur : WebM/Opus, Ogg/Opus ou MP4/AAC)
  webm: { mime: 'audio/webm', sig: [[0x1a, 0x45, 0xdf, 0xa3]] },
  ogg: { mime: 'audio/ogg', sig: [[0x4f, 0x67, 0x67, 0x53]] },
  m4a: { mime: 'audio/mp4' },   // « ftyp » aux octets 4 à 7 (voir registerUpload)
  mp3: { mime: 'audio/mpeg', sig: [[0x49, 0x44, 0x33], [0xff, 0xfb], [0xff, 0xf3], [0xff, 0xf2]] },
};
/** Sons acceptés dans la messagerie seulement : ailleurs un fichier WebM pourrait être une vidéo. */
export const AUDIO_EXT = new Set(['webm', 'ogg', 'm4a', 'mp3']);
export const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);

export const upload = multer({
  storage: multer.diskStorage({
    destination: config.storageDir,
    filename: (_req, _file, cb) => cb(null, crypto.randomBytes(18).toString('hex')),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).slice(1).toLowerCase();
    if (!ALLOWED[ext]) return cb(badRequest(`Type de fichier non autorisé (.${ext || '?'})`));
    cb(null, true);
  },
});

/**
 * Garde-fous AVANT d'écrire quoi que ce soit sur le disque : débit par personne, quota de stockage par personne
 * et espace disque libre minimal. (Multer écrit le fichier dès qu'il arrive : il faut donc refuser avant.)
 */
const uploadRate = rateLimit({
  windowMs: 60_000, limit: config.env === 'test' ? 100000 : 30, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `u${req.user.id}` : ipKeyGenerator(req.ip ?? '')),
  message: { error: { code: 'rate_limited', message: "Trop d'envois de fichiers, patientez un instant." } },
});
export function usedBytes(userId: number): number {
  return get<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE owner_id = ? AND deleted_at IS NULL', userId)?.n ?? 0;
}
export function freeDiskMb(): number | null {
  try { const s = fs.statfsSync(config.storageDir); return Math.floor((s.bavail * s.bsize) / 1048576); } catch { return null; }
}
function quotaGuard(req: any, _res: any, next: any) {
  if (usedBytes(req.user.id) + 1 > config.userQuotaMb * 1048576) {
    return next(new HttpError(413, `Espace de stockage plein (${config.userQuotaMb} Mo par personne). Supprimez d'anciens fichiers.`, 'quota_exceeded'));
  }
  const free = freeDiskMb();
  if (free !== null && free < config.minFreeDiskMb) {
    console.error(`[stockage] espace disque presque plein (${free} Mo libres) : envois refusés`);
    return next(new HttpError(507, "Le stockage du serveur est temporairement saturé. Réessayez plus tard.", 'storage_full'));
  }
  next();
}
export const uploadGuard = [uploadRate, quotaGuard];

/** Vérifie la signature binaire et enregistre les métadonnées. */
export function registerUpload(file: Express.Multer.File, owner: AuthUser, scope: string, imagesOnly = false) {
  const ext = path.extname(file.originalname).slice(1).toLowerCase();
  const spec = ALLOWED[ext];
  const full = path.join(config.storageDir, file.filename);
  const head = Buffer.alloc(12);
  const fd = fs.openSync(full, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  // Un fichier RIFF peut aussi être du son (WAV) ou de la vidéo (AVI) : une image WebP porte « WEBP » juste après la taille
  const sigOk = ((ext !== 'm4a' && ext !== 'mp4') || head.subarray(4, 8).toString('latin1') === 'ftyp') && (!spec.sig || spec.sig.some((sig) => sig.every((b, i) => head[i] === b))) && (ext !== 'webp' || head.subarray(8, 12).toString('latin1') === 'WEBP');
  if ((AUDIO_EXT.has(ext) || ext === 'mp4') && scope !== 'chat') {
    fs.rmSync(full, { force: true });
    throw badRequest('Les sons et les vidéos ne sont acceptés que dans la messagerie');
  }
  if (!sigOk || (imagesOnly && !IMAGE_EXT.has(ext))) {
    fs.rmSync(full, { force: true });
    throw badRequest(imagesOnly ? 'Seules les images PNG, JPEG ou WebP sont acceptées' : 'Le contenu du fichier ne correspond pas à son extension');
  }
  const sha = sha256File(full);
  // multer lit le nom du fichier comme du latin1 alors que les navigateurs l'envoient en UTF-8 : « annoté » devenait « annotÃ© »
  const utf8 = Buffer.from(file.originalname, 'latin1').toString('utf8');
  const safeName = path.basename(utf8.includes('\ufffd') ? file.originalname : utf8).replace(/[^\p{L}\p{N}._ ()'-]/gu, '_').slice(0, 150);
  const r = run(
    'INSERT INTO files(owner_id, scope, original_name, stored_name, mime, size, sha256) VALUES (?,?,?,?,?,?,?)',
    owner.id, scope, safeName, file.filename, spec.mime, file.size, sha,
  );
  // Copie distante (hébergement sans disque permanent) ; les pièces jointes d'UniAssist sont éphémères et n'y vont pas
  if (scope !== 'assist') queueFileUpload(file.filename);
  return { id: r.id, name: safeName, mime: spec.mime, size: file.size };
}

/** Empreinte SHA-256 lue par blocs de 1 Mo : jamais le fichier entier (jusqu'à MAX_UPLOAD_MB) en mémoire d'un coup. */
function sha256File(full: string) {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(full, 'r');
  try {
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

/**
 * Supprime les fichiers téléversés mais jamais rattachés (formulaire abandonné) depuis plus de `hours` heures :
 * sans cela, chaque envoi interrompu laisse un fichier sur le disque pour toujours. Retourne le nombre de fichiers supprimés.
 */
export function purgeOrphanFiles(nowMs = Date.now(), hours = 48) {
  const before = new Date(nowMs - hours * 3600_000).toISOString();
  const orphans = all<{ id: number; stored_name: string }>(
    'SELECT id, stored_name FROM files WHERE scope_id IS NULL AND deleted_at IS NULL AND created_at < ?', before,
  );
  let removed = 0;
  for (const f of orphans) {
    // la ligne d'abord : si une autre table y fait encore référence (clé étrangère), on n'efface rien
    try { run('DELETE FROM files WHERE id = ?', f.id); } catch { continue; }
    fs.rmSync(filePath(f), { force: true });
    queueFileDelete(f.stored_name);
    removed++;
  }
  return removed;
}

/** Efface définitivement des fichiers (ligne puis contenu), par exemple les photos de statuts expirés. */
export function removeFiles(ids: number[]) {
  let removed = 0;
  for (const id of ids) {
    const f = get<{ id: number; stored_name: string }>('SELECT id, stored_name FROM files WHERE id = ?', id);
    if (!f) continue;
    try { run('DELETE FROM files WHERE id = ?', f.id); } catch { continue; }
    fs.rmSync(filePath(f), { force: true });
    queueFileDelete(f.stored_name);
    removed++;
  }
  return removed;
}

/** Rattache un fichier téléversé à l'entité métier ; seul son propriétaire peut le faire. */
export function claimFile(fileId: number | null | undefined, user: AuthUser, scope: string, scopeId: number) {
  if (!fileId) return null;
  const f = get<any>('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL', fileId);
  if (!f || f.owner_id !== user.id || f.scope !== scope) throw badRequest('Pièce jointe invalide');
  if (f.scope_id && f.scope_id !== scopeId) throw badRequest('Pièce jointe déjà utilisée');
  run('UPDATE files SET scope_id = ? WHERE id = ?', scopeId, fileId);
  return fileId;
}

export function readTextFile(fileId: number): string | null {
  const f = get<any>('SELECT * FROM files WHERE id = ?', fileId);
  if (!f || !f.mime.startsWith('text/')) return null;
  try {
    return fs.readFileSync(path.join(config.storageDir, f.stored_name), 'utf8').slice(0, 200_000);
  } catch { return null; }   // fichier absent du disque (hébergement sans disque permanent, pas encore rechargé) : pas de texte indexé
}

/** Copie un fichier (transfert d'un message) : la copie appartient à la personne qui transfère et vit indépendamment de l'original. */
export async function copyFileTo(fileId: number, owner: AuthUser, scope: string) {
  const f = assertFileAccess(owner, fileId);
  const from = await ensureLocalFile(f.stored_name);
  if (!fs.existsSync(from)) throw notFound('Fichier');
  const name = `${crypto.randomBytes(16).toString('hex')}${path.extname(f.stored_name)}`;
  await fs.promises.copyFile(from, path.join(config.storageDir, name));
  const r = run('INSERT INTO files(owner_id, scope, original_name, stored_name, mime, size, sha256) VALUES (?,?,?,?,?,?,?)', owner.id, scope, f.original_name, name, f.mime, f.size, f.sha256);
  queueFileUpload(name);
  return r.id as number;
}

type Checker = (user: AuthUser, scopeId: number | null, file: any) => boolean;
const checkers = new Map<string, Checker>();
export function registerFileScope(scope: string, fn: Checker) {
  checkers.set(scope, fn);
}

export function assertFileAccess(user: AuthUser, fileId: number) {
  const f = get<any>('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL', fileId);
  if (!f) throw notFound('Fichier');
  if (f.owner_id === user.id) return f;
  const check = checkers.get(f.scope);
  if (!check || !f.scope_id || !check(user, f.scope_id, f)) throw forbidden("Vous n'avez pas accès à ce fichier");
  return f;
}

export function filePath(f: { stored_name: string }) {
  return path.join(config.storageDir, f.stored_name);
}
