import { getDb, all, get, run, tx } from '../db.ts';

// Suppression des comptes de démonstration (@demo.uniconnect.ci) SANS toucher aux comptes réels.
// Les clés étrangères de la base n'ont pas toutes un effacement en cascade : on suit donc, table par table, tout ce qui dépend
// des comptes supprimés (messages, devoirs, présences…) et on le supprime d'abord, puis on vérifie que plus rien n'est orphelin.
// Tout se fait dans une seule transaction : en cas de doute, rien n'est modifié.
export const DEMO_EMAIL_LIKE = '%@demo.uniconnect.ci';

interface Fk { table: string; from: string; parent: string; to: string; onDelete: string; nullable: boolean }
export interface PurgeReport { demoAccounts: number; realAccounts: number; tables: Record<string, number>; detached: Record<string, number>; leftovers: Record<string, number>; applied: boolean }

const chunks = <T>(a: T[], n = 400) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));
const ph = (n: number) => Array(n).fill('?').join(',');
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

function foreignKeys(): Fk[] {
  const out: Fk[] = [];
  for (const t of all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
    const notNull = new Map(all<any>(`PRAGMA table_info(${q(t.name)})`).map((c) => [c.name, c.notnull === 1 || c.pk > 0]));
    for (const r of all<any>(`PRAGMA foreign_key_list(${q(t.name)})`)) out.push({ table: t.name, from: r.from, parent: r.table, to: r.to || 'id', onDelete: String(r.on_delete).toUpperCase(), nullable: !notNull.get(r.from) });
  }
  return out;
}

export function demoPlan() {
  const demoIds = all<{ id: number }>('SELECT id FROM users WHERE email LIKE ?', DEMO_EMAIL_LIKE).map((r) => r.id);
  const fks = foreignKeys();
  const plan = new Map<string, Set<number>>();     // table → rowid des lignes à supprimer
  const order: string[] = [];                      // tables, enfants avant parents
  const detach: { table: string; col: string; ids: number[] }[] = [];   // colonnes facultatives : remises à NULL, la ligne est conservée (ex. offres importées)
  const visit = (table: string, rowids: number[]) => {
    if (!rowids.length) return;
    for (const fk of fks.filter((f) => f.parent === table)) {
      if (fk.onDelete === 'SET NULL') continue;    // SQLite met la colonne à NULL : la ligne reste
      const keys = new Set<unknown>();
      for (const c of chunks(rowids)) for (const r of all<any>(`SELECT ${q(fk.to)} AS k FROM ${q(table)} WHERE rowid IN (${ph(c.length)})`, ...c)) if (r.k != null) keys.add(r.k);
      if (!keys.size) continue;
      const fresh: number[] = [];
      const seen = plan.get(fk.table) ?? new Set<number>();
      for (const c of chunks([...keys])) for (const r of all<{ rid: number }>(`SELECT rowid AS rid FROM ${q(fk.table)} WHERE ${q(fk.from)} IN (${ph(c.length)})`, ...c)) if (!seen.has(r.rid)) { seen.add(r.rid); fresh.push(r.rid); }
      if (!fresh.length) continue;
      if (fk.onDelete !== 'CASCADE' && fk.nullable) {   // on garde la ligne : seul le lien vers le compte supprimé disparaît
        for (const r of fresh) seen.delete(r);
        detach.push({ table: fk.table, col: fk.from, ids: fresh });
        continue;
      }
      plan.set(fk.table, seen);
      visit(fk.table, fresh);
      if (!order.includes(fk.table)) order.unshift(fk.table);   // découvert après ses propres enfants : il passe devant eux dans la liste
    }
  };
  const users = new Set<number>(all<{ rid: number }>('SELECT rowid AS rid FROM users WHERE email LIKE ?', DEMO_EMAIL_LIKE).map((r) => r.rid));
  plan.set('users', users);
  visit('users', [...users]);
  return { demoIds, plan, order: order.reverse(), detach };
}

/** Supprime (apply) ou seulement compte (dry-run) les comptes de démonstration et tout ce qui en dépend. */
export function purgeDemoAccounts(apply: boolean): PurgeReport {
  const db = getDb();
  const count = (sql: string, ...p: unknown[]) => get<{ n: number }>(sql, ...p)!.n;
  const report: PurgeReport = {
    demoAccounts: count('SELECT COUNT(*) AS n FROM users WHERE email LIKE ?', DEMO_EMAIL_LIKE),
    realAccounts: count('SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE ?', DEMO_EMAIL_LIKE),
    tables: {}, detached: {}, leftovers: {}, applied: false,
  };
  const ROLLBACK = new Error('dry-run');
  try {
    tx(() => {
      db.exec('PRAGMA defer_foreign_keys = ON');
      const { plan, order, detach } = demoPlan();
      for (const d of detach) {
        let n = 0;
        for (const c of chunks(d.ids)) n += run(`UPDATE ${q(d.table)} SET ${q(d.col)} = NULL WHERE rowid IN (${ph(c.length)})`, ...c).changes;
        if (n) report.detached[`${d.table}.${d.col}`] = (report.detached[`${d.table}.${d.col}`] ?? 0) + n;
      }
      for (const table of [...order.filter((t) => t !== 'users'), 'users']) {
        const ids = [...(plan.get(table) ?? [])];
        if (!ids.length) continue;
        let n = 0;
        for (const c of chunks(ids)) n += run(`DELETE FROM ${q(table)} WHERE rowid IN (${ph(c.length)})`, ...c).changes;
        if (n) report.tables[table] = n;
      }
      // Traces techniques portant l'adresse e-mail seule (pas de lien vers le compte)
      for (const [table, col] of [['login_history', 'email'], ['mail_outbox', 'to_email']] as const) {
        try { const n = run(`DELETE FROM ${q(table)} WHERE ${q(col)} LIKE ?`, DEMO_EMAIL_LIKE).changes; if (n) report.tables[table] = (report.tables[table] ?? 0) + n; } catch { /* table absente */ }
      }
      // La pastille « Démo » du haut de l'application n'a plus lieu d'être : les contenus d'exemple liés aux comptes ont disparu
      run("INSERT INTO settings(key, value) VALUES ('demo.mode', 'false') ON CONFLICT(key) DO UPDATE SET value = 'false', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
      // Ce qui reste d'exemple et n'est lié à aucun compte : l'organisation (facultés, filières, salles…), qu'un vrai compte peut utiliser
      for (const t of ['faculties', 'departments', 'programs', 'class_groups', 'rooms', 'subjects', 'clubs', 'services', 'map_buildings', 'academic_calendar']) {
        try { const n = count(`SELECT COUNT(*) AS n FROM ${q(t)}`); if (n) report.leftovers[t] = n; } catch { /* table absente */ }
      }
      const orphans = all<any>('PRAGMA foreign_key_check');
      if (orphans.length) throw new Error(`suppression annulée : ${orphans.length} ligne(s) orpheline(s), par exemple dans « ${orphans[0].table} »`);
      if (count('SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE ?', DEMO_EMAIL_LIKE) !== report.realAccounts) throw new Error('suppression annulée : le nombre de comptes réels a changé');
      if (!apply) throw ROLLBACK;
    });
    report.applied = true;
  } catch (e) { if (e !== ROLLBACK) throw e; }
  return report;
}
