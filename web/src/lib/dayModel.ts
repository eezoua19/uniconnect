/**
 * Journée type de l'université (modèle d'emploi du temps) : deux blocs de cours le matin, une pause courte, la pause de midi, puis l'après-midi.
 * Les bornes sont en minutes depuis minuit, heure locale. Utilisé par l'emploi du temps et par l'anneau de la journée.
 */
export const DAY_START = 480, DAY_END = 1020;
export const MODEL_BREAKS: { from: number; to: number; label: string }[] = [
  { from: 590, to: 620, label: 'Pause' },
  { from: 730, to: 840, label: 'Pause de midi' },
];

export interface RingArc { from: number; to: number; kind: 'class' | 'exam' | 'break' }

/** Arcs de l'anneau pour une journée : cours réels (en minutes locales) et pauses du modèle qui ne tombent pas sur un cours. */
export function ringArcs(slots: { startMin: number; endMin: number; kind?: string }[]): RingArc[] {
  const arcs: RingArc[] = slots.map((s) => ({ from: Math.max(DAY_START, s.startMin), to: Math.min(DAY_END, s.endMin), kind: s.kind === 'EXAMEN' ? 'exam' as const : 'class' as const })).filter((a) => a.to > a.from);
  for (const b of MODEL_BREAKS) {
    // une pause n'est montrée que là où aucun cours n'a lieu
    let cur = b.from;
    for (const a of [...arcs].filter((x) => x.kind !== 'break' && x.to > b.from && x.from < b.to).sort((x, y) => x.from - y.from)) {
      if (a.from > cur) arcs.push({ from: cur, to: a.from, kind: 'break' });
      cur = Math.max(cur, a.to);
    }
    if (cur < b.to) arcs.push({ from: cur, to: b.to, kind: 'break' });
  }
  return arcs.sort((a, b) => a.from - b.from);
}
