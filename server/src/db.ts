import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';

type Param = string | number | bigint | null | Uint8Array;

let db: DatabaseSync;

export function openDb(file = config.dbPath) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  // Recherche insensible aux accents et à la casse : unaccent(col) LIKE '%terme%'
  db.function('unaccent', { deterministic: true }, (v: unknown) =>
    v == null ? null : String(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''),
  );
  return db;
}

export function getDb() {
  if (!db) openDb();
  return db;
}

const cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
function stmt(sql: string) {
  const d = getDb();
  let s = cache.get(sql);
  if (!s) {
    s = d.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

function norm(params: unknown[]): Param[] {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : (p as Param)));
}

export function all<T = any>(sql: string, ...params: unknown[]): T[] {
  return stmt(sql).all(...norm(params)) as T[];
}
export function get<T = any>(sql: string, ...params: unknown[]): T | undefined {
  return stmt(sql).get(...norm(params)) as T | undefined;
}
export function run(sql: string, ...params: unknown[]) {
  const r = stmt(sql).run(...norm(params));
  return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
}

let depth = 0;
/** Transaction imbriquable (SAVEPOINT) : tout ou rien. */
export function tx<T>(fn: () => T): T {
  const d = getDb();
  const name = `sp${depth++}`;
  d.exec(`SAVEPOINT ${name}`);
  try {
    const out = fn();
    d.exec(`RELEASE ${name}`);
    return out;
  } catch (e) {
    d.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
    throw e;
  } finally {
    depth--;
  }
}

export function now() {
  return new Date().toISOString();
}

export function migrate() {
  const d = getDb();
  d.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const dir = path.join(config.root, 'migrations');
  const applied = new Set(all<{ version: string }>('SELECT version FROM schema_migrations').map((r) => r.version));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const done: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    tx(() => {
      d.exec(sql);
      run('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)', f, now());
    });
    done.push(f);
  }
  return done;
}

export function closeDb() {
  cache.clear();
  db?.close();
  db = undefined as any;
}
