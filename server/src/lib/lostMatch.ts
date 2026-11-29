import { all, get } from '../db.ts';
import { notify } from './notify.ts';

const STOP = new Set(['avec', 'dans', 'pour', 'sans', 'mon', 'mes', 'une', 'des', 'les', 'sur', 'sous', 'petit', 'petite', 'grand', 'grande', 'noir', 'noire', 'bleu', 'bleue', 'rouge', 'blanc', 'blanche', 'objet', 'perdu', 'perdue', 'trouve', 'trouvee', 'trouvé', 'trouvée', 'amphi', 'salle', 'batiment', 'bâtiment']);

/** Mots significatifs d'un texte : minuscules, sans accents, 4 lettres ou plus, hors mots courants. */
export function keywords(s: string): Set<string> {
  return new Set(s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)));
}

/** Deux déclarations se ressemblent si elles sont de la même catégorie, rapprochées de moins de 30 jours et partagent au moins un mot significatif du titre. */
export function similar(a: { title: string; category: string; occurred_on: string }, b: { title: string; category: string; occurred_on: string }): boolean {
  if (a.category !== b.category) return false;
  if (Math.abs(Date.parse(a.occurred_on) - Date.parse(b.occurred_on)) > 30 * 86_400_000) return false;
  const ka = keywords(a.title);
  for (const w of keywords(b.title)) if (ka.has(w)) return true;
  return false;
}

/**
 * À chaque nouvelle déclaration, cherche une déclaration de nature opposée (perdu ↔ trouvé) encore ouverte et prévient les DEUX déclarants.
 * Aucune information personnelle n'est transmise : la notification ne contient que le titre de l'objet ; le contact passe par UniChat.
 */
export function matchLostFound(itemId: number): number {
  const it = get<any>('SELECT * FROM lost_items WHERE id = ? AND hidden = 0', itemId);
  if (!it || (it.kind !== 'lost' && it.kind !== 'found')) return 0;
  const opposite = it.kind === 'lost' ? 'found' : 'lost';
  const candidates = all<any>("SELECT * FROM lost_items WHERE kind = ? AND status = ? AND hidden = 0 AND reporter_id != ? AND category = ? ORDER BY id DESC LIMIT 200", opposite, opposite, it.reporter_id, it.category);
  let n = 0;
  for (const c of candidates) {
    if (!similar(it, c)) continue;
    const [lostItem, foundItem] = it.kind === 'lost' ? [it, c] : [c, it];
    n += notify([lostItem.reporter_id], { category: 'lost', title: 'Un objet retrouvé ressemble au vôtre', body: foundItem.title, link: `/trouve/${foundItem.id}`, priority: 'high', dedupeKey: `match:${lostItem.id}:${foundItem.id}` });
    n += notify([foundItem.reporter_id], { category: 'lost', title: 'Quelqu’un a peut-être perdu cet objet', body: lostItem.title, link: `/trouve/${lostItem.id}`, dedupeKey: `match:${foundItem.id}:${lostItem.id}` });
  }
  return n;
}
