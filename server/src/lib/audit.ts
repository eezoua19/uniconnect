import type { Request } from 'express';
import { all, get, run, tx, now } from '../db.ts';
import { sha256 } from './security.ts';

type Severity = 'info' | 'warning' | 'critical';

/**
 * Journal d'audit chaîné : chaque entrée inclut le hash de la précédente.
 * Les triggers SQL interdisent UPDATE/DELETE ; la chaîne permet de détecter
 * une altération faite en dehors de l'application (verifyAuditChain).
 */
export function audit(
  req: Request | null,
  action: string,
  entity?: string | null,
  entityId?: string | number | null,
  details?: unknown,
  severity: Severity = 'info',
) {
  return tx(() => {
    const prev = get<{ hash: string }>('SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1')?.hash ?? 'GENESIS';
    const at = now();
    const actor = req?.user?.id ?? null;
    const d = details === undefined ? null : JSON.stringify(details);
    const ip = req?.ip ?? null;
    const hash = sha256([prev, at, actor, action, entity ?? '', entityId ?? '', d ?? '', severity].join('|'));
    run(
      'INSERT INTO audit_logs(at, actor_id, action, entity, entity_id, details, ip, severity, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)',
      at, actor, action, entity ?? null, entityId == null ? null : String(entityId), d, ip, severity, prev, hash,
    );
  });
}

export function verifyAuditChain() {
  let prev = 'GENESIS';
  let count = 0;
  for (const r of all<any>('SELECT * FROM audit_logs ORDER BY id')) {
    const expected = sha256([prev, r.at, r.actor_id, r.action, r.entity ?? '', r.entity_id ?? '', r.details ?? '', r.severity].join('|'));
    if (r.prev_hash !== prev || r.hash !== expected) return { ok: false, brokenAt: r.id, checked: count };
    prev = r.hash;
    count++;
  }
  return { ok: true, checked: count };
}
