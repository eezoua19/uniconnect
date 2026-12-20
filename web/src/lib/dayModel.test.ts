import { describe, expect, test } from 'vitest';
import { ringArcs } from './dayModel';

describe('anneau de la journée', () => {
  test('les pauses du modèle apparaissent en jaune quand aucun cours ne les occupe', () => {
    const arcs = ringArcs([{ startMin: 480, endMin: 590 }, { startMin: 620, endMin: 730 }, { startMin: 840, endMin: 1020 }]);
    expect(arcs.filter((a) => a.kind === 'break')).toEqual([{ from: 590, to: 620, kind: 'break' }, { from: 730, to: 840, kind: 'break' }]);
    expect(arcs.filter((a) => a.kind === 'class')).toHaveLength(3);
  });
  test('un cours placé sur une pause la remplace ; un examen garde sa propre couleur', () => {
    const arcs = ringArcs([{ startMin: 600, endMin: 700, kind: 'EXAMEN' }]);
    expect(arcs.find((a) => a.kind === 'exam')).toEqual({ from: 600, to: 700, kind: 'exam' });
    expect(arcs.some((a) => a.kind === 'break' && a.from < 700 && a.to > 600 && a.from >= 600)).toBe(false);   // la pause de 590-620 est réduite à 590-600
    expect(arcs.find((a) => a.kind === 'break' && a.from === 590)?.to).toBe(600);
  });
  test('les créneaux hors de la journée type sont coupés aux bornes', () => {
    const arcs = ringArcs([{ startMin: 400, endMin: 500 }, { startMin: 1000, endMin: 1200 }]).filter((a) => a.kind === 'class');
    expect(arcs).toEqual([{ from: 480, to: 500, kind: 'class' }, { from: 1000, to: 1020, kind: 'class' }]);
  });
  test('jour sans cours : uniquement les pauses du modèle', () => {
    expect(ringArcs([]).every((a) => a.kind === 'break')).toBe(true);
  });
});
