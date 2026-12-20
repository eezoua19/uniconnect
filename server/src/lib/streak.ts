/**
 * Série d'assiduité : nombre de jours de cours d'affilée sans absence, d'après les séances pointées.
 *  - une journée compte si l'étudiant a été présent ou en retard à au moins une séance et n'a aucune absence ;
 *  - une journée où tout est « excusé » ne compte pas mais ne casse rien ;
 *  - les jours sans séance sont ignorés (week-ends, vacances) ;
 *  - une absence casse la série ; si l'équipe pédagogique la corrige (excusée, présente), la série est recalculée.
 * L'heure est UTC, qui est aussi l'heure d'Abidjan.
 */
export interface DayRecord { day: string; status: 'present' | 'late' | 'absent' | 'excused' }
export interface Streak { current: number; best: number; lastDay: string | null }

export function attendanceStreak(records: DayRecord[]): Streak {
  const days = new Map<string, { ok: number; absent: number }>();
  for (const r of records) {
    const d = days.get(r.day) ?? { ok: 0, absent: 0 };
    if (r.status === 'present' || r.status === 'late') d.ok++; else if (r.status === 'absent') d.absent++;
    days.set(r.day, d);
  }
  const ordered = [...days.entries()].sort((a, b) => b[0].localeCompare(a[0]));   // du plus récent au plus ancien
  let current = 0, best = 0, run = 0, broken = false;
  for (const [, d] of ordered) {
    if (d.absent) { best = Math.max(best, run); run = 0; broken = true; continue; }
    if (!d.ok) continue;   // journée entièrement excusée : neutre
    run++;
    if (!broken) current = run;
  }
  best = Math.max(best, run);
  return { current, best: Math.max(best, current), lastDay: ordered.find(([, d]) => d.ok && !d.absent)?.[0] ?? null };
}
