/**
 * Classement par équipe (filière ou promo). Pour qu'une grande promo ne gagne pas par le seul nombre,
 * on additionne les `counted` meilleurs scores de chaque équipe.
 */
export interface TeamScore { user_id: number; points: number; program_id: number; program_code: string; program_name: string; level_id: number; level_code: string }
export interface Team { rank: number; key: string; code: string; name: string; points: number; players: number }
export type TeamKind = 'program' | 'promo';

export const teamKey = (kind: TeamKind, r: { program_id: number | null; level_id: number | null }) => (kind === 'program' ? `${r.program_id}` : `${r.program_id}-${r.level_id}`);

export function rankTeams(rows: TeamScore[], kind: TeamKind, counted: number): Team[] {
  const teams = new Map<string, { code: string; name: string; scores: number[] }>();
  for (const r of rows) {
    const key = teamKey(kind, r);
    let t = teams.get(key);
    if (!t) {
      t = kind === 'program' ? { code: r.program_code, name: r.program_name, scores: [] } : { code: `${r.level_code} ${r.program_code}`, name: r.program_name, scores: [] };
      teams.set(key, t);
    }
    t.scores.push(r.points);
  }
  const sorted = [...teams].map(([key, t]) => ({
    key, code: t.code, name: t.name, players: t.scores.length,
    points: t.scores.sort((a, b) => b - a).slice(0, counted).reduce((s, n) => s + n, 0),
  })).sort((a, b) => b.points - a.points || a.code.localeCompare(b.code));
  return withRank(sorted);
}

/** Places « à la compétition » sur une liste déjà triée : les ex æquo partagent la place, la suivante est sautée. */
export function withRank<T extends { points: number }>(sorted: T[]): (T & { rank: number })[] {
  const out: (T & { rank: number })[] = [];
  sorted.forEach((t, i) => out.push({ ...t, rank: i > 0 && sorted[i - 1].points === t.points ? out[i - 1].rank : i + 1 }));
  return out;
}
