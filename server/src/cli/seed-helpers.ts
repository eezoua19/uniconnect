import { get, run, tx } from '../db.ts';
import { ROLES, PERMISSIONS, ROLE_DEFAULTS } from '../lib/rbac.ts';

/** Synchronise le catalogue de rôles et permissions en base (idempotent). */
export function syncRbac() {
  tx(() => {
    for (const r of ROLES) {
      run('INSERT INTO roles(code, name, description, rank) VALUES (?,?,?,?) ON CONFLICT(code) DO UPDATE SET name = excluded.name, description = excluded.description, rank = excluded.rank', r.code, r.name, r.description, r.rank);
    }
    for (const p of PERMISSIONS) {
      run('INSERT INTO permissions(code, module, description, sensitive) VALUES (?,?,?,?) ON CONFLICT(code) DO UPDATE SET module = excluded.module, description = excluded.description, sensitive = excluded.sensitive', p.code, p.module, p.description, p.sensitive ? 1 : 0);
    }
    // (Ré)applique les permissions par défaut de chaque rôle
    for (const [role, perms] of Object.entries(ROLE_DEFAULTS)) {
      const roleRow = get<any>('SELECT id FROM roles WHERE code = ?', role);
      run('DELETE FROM role_permissions WHERE role_id = ?', roleRow.id);
      for (const code of perms) run('INSERT INTO role_permissions(role_id, permission_id) SELECT ?, id FROM permissions WHERE code = ?', roleRow.id, code);
    }
  });
}
