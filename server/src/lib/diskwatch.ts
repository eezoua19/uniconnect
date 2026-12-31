import fs from 'node:fs';
import { all } from '../db.ts';
import { config } from '../config.ts';
import { notify } from './notify.ts';
import { freeDiskMb } from './files.ts';

// Surveillance de l'espace disque : avant que les envois de fichiers soient refusés (seuil MIN_FREE_DISK_MB), les administrateurs sont
// prévenus une fois par jour et par niveau. Le seuil d'avertissement vaut au moins deux fois le seuil de refus.
export type DiskLevel = 'ok' | 'warn' | 'critical' | 'unknown';

export const diskWarnMb = () => Math.max(config.diskWarnMb, config.minFreeDiskMb * 2);

export function diskLevel(freeMb: number | null): DiskLevel {
  if (freeMb === null) return 'unknown';
  if (freeMb < config.minFreeDiskMb) return 'critical';
  if (freeMb < diskWarnMb()) return 'warn';
  return 'ok';
}

export function diskStatus() {
  const freeMb = freeDiskMb();
  let storageMb = 0;
  try { for (const f of fs.readdirSync(config.storageDir)) { try { storageMb += fs.statSync(`${config.storageDir}/${f}`).size; } catch { /* fichier disparu */ } } } catch { /* dossier absent */ }
  return { freeMb, warnMb: diskWarnMb(), minFreeMb: config.minFreeDiskMb, storageMb: Math.round(storageMb / 1048576), level: diskLevel(freeMb) };
}

/** Prévient les administrateurs si l'espace libre est bas. Renvoie le niveau constaté. */
export function checkDisk(freeMb: number | null = freeDiskMb()): DiskLevel {
  const level = diskLevel(freeMb);
  if (level !== 'warn' && level !== 'critical') return level;
  const admins = all<{ id: number }>(
    `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
     WHERE r.code IN ('admin','superadmin') AND u.status = 'active'`,
  ).map((r) => r.id);
  const day = new Date().toISOString().slice(0, 10);
  notify(admins, {
    category: 'security', priority: 'high', link: '/admin',
    title: level === 'critical' ? 'Disque presque plein : les envois de fichiers sont refusés' : 'Espace disque bas',
    body: `Il reste ${freeMb} Mo libres sur le serveur (alerte sous ${diskWarnMb()} Mo, envois refusés sous ${config.minFreeDiskMb} Mo). Supprime d'anciens fichiers ou agrandis le disque.`,
    dedupeKey: `disk:${level}:${day}`,
  });
  console.error(`[disque] ${freeMb} Mo libres (${level})`);
  return level;
}
