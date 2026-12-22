import { z } from 'zod';
import { all, get, run, tx } from '../db.ts';

/** Contenus de jeux : un type = une forme de JSON, validée à l'entrée. */
export const KINDS = ['qcm', 'vf', 'term', 'order', 'puzzle'] as const;
export type Kind = (typeof KINDS)[number];

const s = (max: number) => z.string().trim().min(1).max(max);
export const payloadSchemas = {
  qcm: z.object({ q: s(300), choices: z.array(s(120)).min(2).max(5), answer: z.number().int().min(0) })
    .refine((p) => p.answer < p.choices.length, { message: 'La bonne réponse doit être l’un des choix', path: ['answer'] })
    .refine((p) => new Set(p.choices.map((c) => c.toLowerCase())).size === p.choices.length, { message: 'Deux choix identiques', path: ['choices'] }),
  vf: z.object({ q: s(300), answer: z.boolean() }),
  // Un terme sert au pendu, aux mots mêlés, aux mots croisés et aux cartes mémoire.
  term: z.object({ term: s(24).regex(/^[\p{L}][\p{L}' -]*$/u, 'Lettres uniquement'), clue: s(200), definition: s(400).optional() }),
  order: z.object({ title: s(200), steps: z.array(s(160)).min(3).max(8) }),
  puzzle: z.object({ prompt: s(400), answers: z.array(s(60)).min(1).max(6), hint: s(200).optional() }),
} as const;

export const validatePayload = (kind: Kind, payload: unknown) => payloadSchemas[kind].parse(payload);

/** Mélange de Fisher-Yates. */
export function shuffle<T>(list: readonly T[], rnd: () => number = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Mélange les choix d'une question à choix multiples en gardant la bonne réponse correcte. */
export function shuffleQcm(p: { q: string; choices: string[]; answer: number }, rnd: () => number = Math.random) {
  const order = shuffle(p.choices.map((_, i) => i), rnd);
  return { q: p.q, choices: order.map((i) => p.choices[i]), answer: order.indexOf(p.answer) };
}

/** Texte comparable : minuscules, sans accents, sans espaces superflus. */
export const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const puzzleOk = (p: { answers: string[] }, given: string) => { const g = norm(given); return !!g && p.answers.some((a) => norm(a) === g); };

export interface ItemRow { id: number; kind: Kind; subject: string; level: number; payload: any; explanation: string | null; author_id: number | null; starter: number }
export const parseRow = (r: any): ItemRow => ({ ...r, payload: JSON.parse(r.payload) });

/** Matières disposant d'au moins un élément du type demandé. */
export const subjectsFor = (kinds: Kind[]) => all<{ subject: string; n: number }>(
  `SELECT subject, COUNT(*) AS n FROM game_items WHERE archived_at IS NULL AND kind IN (${kinds.map(() => '?').join(',')}) GROUP BY subject ORDER BY subject COLLATE NOCASE`, ...kinds);

/** Tire au hasard des éléments d'un type (et d'une matière, ou de toutes). */
export function drawItems(kinds: Kind[], subject: string | null, limit: number): ItemRow[] {
  const rows = all<any>(
    `SELECT * FROM game_items WHERE archived_at IS NULL AND kind IN (${kinds.map(() => '?').join(',')}) ${subject ? 'AND subject = ? COLLATE NOCASE' : ''} ORDER BY RANDOM() LIMIT ?`,
    ...kinds, ...(subject ? [subject] : []), limit,
  );
  return rows.map(parseRow);
}

let seeded = false;
/** Insère les contenus de départ une seule fois (si la banque est vide de contenus de départ). */
export async function ensureStarterContent() {
  if (seeded) return;
  seeded = true;
  if (get<any>('SELECT 1 AS x FROM game_items WHERE starter = 1 LIMIT 1')) return;
  const { STARTER } = await import('./gamesStarter.ts');
  tx(() => {
    for (const it of STARTER) {
      validatePayload(it.kind, it.payload);
      run('INSERT INTO game_items(kind, subject, level, payload, explanation, starter) VALUES (?,?,?,?,?,1)', it.kind, it.subject, it.level ?? 1, JSON.stringify(it.payload), it.explanation ?? null);
    }
  });
}
/** Pour les tests : permet de réinsérer le contenu de départ sur une base neuve. */
export const resetStarterFlag = () => { seeded = false; };
