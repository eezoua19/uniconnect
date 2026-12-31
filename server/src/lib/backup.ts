import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import { getDb, openDb, closeDb, run, get, now } from '../db.ts';

const sha256File = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const KEEP = 14;

/** Sauvegarde cohérente à chaud (VACUUM INTO) + empreinte SHA-256 enregistrée dans la table `backups`. */
export function createBackup(createdBy: number | null = null) {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const file = path.join(config.backupDir, `uniconnect-${now().replace(/[:.]/g, '-')}.db`);
  try {
    getDb().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const sha = sha256File(file);
    const size = fs.statSync(file).size;
    run('INSERT INTO backups(file_name, size, sha256, status, created_by) VALUES (?,?,?,?,?)', path.basename(file), size, sha, 'ok', createdBy);
    // Rétention : on conserve les KEEP plus récentes
    const all = fs.readdirSync(config.backupDir).filter((f) => /^uniconnect-.*\.db$/.test(f)).sort().reverse();
    for (const old of all.slice(KEEP)) fs.rmSync(path.join(config.backupDir, old), { force: true });
    // Seconde copie hors du disque du serveur (si configurée). Un échec ne fait pas échouer la sauvegarde locale mais est enregistré.
    let copied: string | null = null;
    if (config.backupCopyDir) {
      try {
        fs.mkdirSync(config.backupCopyDir, { recursive: true });
        const dest = path.join(config.backupCopyDir, path.basename(file));
        fs.copyFileSync(file, dest);
        if (sha256File(dest) !== sha) throw new Error('empreinte différente après copie');
        copied = dest;
        const mirror = fs.readdirSync(config.backupCopyDir).filter((f) => /^uniconnect-.*\.db$/.test(f)).sort().reverse();
        for (const old of mirror.slice(KEEP)) fs.rmSync(path.join(config.backupCopyDir, old), { force: true });
      } catch (err: any) {
        console.error('[backup] copie externe impossible :', err?.message);
        run('INSERT INTO backups(file_name, status, created_by) VALUES (?, ?, ?)', `${path.basename(file)} (copie externe)`, 'failed', createdBy);
      }
    }
    if (config.backupCopyDir) mirrorFiles();
    return { file, size, sha256: sha, copied };
  } catch (e) {
    run('INSERT INTO backups(file_name, status, created_by) VALUES (?, ?, ?)', path.basename(file), 'failed', createdBy);
    fs.rmSync(file, { force: true });
    throw e;
  }
}

/**
 * Copie les fichiers envoyés (photos, documents) qui manquent encore dans BACKUP_COPY_DIR/files. Les noms stockés sont uniques et
 * ne changent jamais : on ne copie que ce qui est nouveau, et on ne supprime rien (un fichier retiré de l'application reste récupérable).
 */
export function mirrorFiles(): { copied: number; failed: number } {
  const out = { copied: 0, failed: 0 };
  if (!config.backupCopyDir) return out;
  try {
    const dest = path.join(config.backupCopyDir, 'files');
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(config.storageDir)) {
      const from = path.join(config.storageDir, name), to = path.join(dest, name);
      try {
        if (!fs.statSync(from).isFile() || fs.existsSync(to)) continue;
        fs.copyFileSync(from, to + '.part'); fs.renameSync(to + '.part', to); out.copied++;
      } catch { out.failed++; }
    }
  } catch (err: any) { console.error('[backup] copie des fichiers impossible :', err?.message); out.failed++; }
  if (out.failed) run('INSERT INTO backups(file_name, status) VALUES (?, ?)', `fichiers envoyés (${out.failed} non copiés)`, 'failed');
  return out;
}

export interface RestoreResult { restoredFrom: string; safetyCopy: string; tables: number; integrity: string }

/**
 * Restaure une sauvegarde. Étapes de prudence :
 *  1. le fichier doit être une base SQLite valide (en-tête + PRAGMA integrity_check = ok) ;
 *  2. si la sauvegarde est enregistrée, son empreinte SHA-256 doit correspondre (détecte une altération) ;
 *  3. la base actuelle est copiée dans « *.before-restore-<date> » avant d'être remplacée ;
 *  4. les migrations sont rejouées (une sauvegarde plus ancienne est mise à niveau).
 * À exécuter serveur arrêté (les connexions ouvertes pointeraient sur l'ancien fichier).
 */
export function restoreBackup(file: string, opts: { skipChecksum?: boolean } = {}): RestoreResult {
  const src = path.resolve(file);
  if (!fs.existsSync(src)) throw new Error(`Sauvegarde introuvable : ${src}`);
  const head = Buffer.alloc(16);
  const fd = fs.openSync(src, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  if (head.toString('utf8', 0, 15) !== 'SQLite format 3') throw new Error("Ce fichier n'est pas une base SQLite");

  // 1) l'empreinte d'abord : un fichier modifié ne doit même pas être confié à l'analyseur SQLite
  if (!opts.skipChecksum) {
    const rec = get<any>('SELECT sha256 FROM backups WHERE file_name = ? AND status = ?', path.basename(src), 'ok');
    if (rec?.sha256 && rec.sha256 !== sha256File(src)) throw new Error("Empreinte SHA-256 différente de celle enregistrée : la sauvegarde a été modifiée");
  }
  // 2) puis l'intégrité SQLite (une erreur d'ouverture est aussi une corruption, avec un message clair)
  let integrity: string, tables: number;
  try {
    const probe = new DatabaseSync(src, { readOnly: true });
    try {
      integrity = String((probe.prepare('PRAGMA integrity_check').get() as any).integrity_check);
      tables = (probe.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get() as any).n;
    } finally { probe.close(); }
  } catch (e) { throw new Error(`Sauvegarde corrompue : ${(e as Error).message}`); }
  if (integrity !== 'ok') throw new Error(`Sauvegarde corrompue : ${integrity}`);

  const dbFile = config.dbPath;
  const safety = `${dbFile}.before-restore-${now().replace(/[:.]/g, '-')}`;
  closeDb();
  if (fs.existsSync(dbFile)) fs.copyFileSync(dbFile, safety);
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
  fs.copyFileSync(src, dbFile);
  openDb();
  return { restoredFrom: src, safetyCopy: safety, tables, integrity };
}
