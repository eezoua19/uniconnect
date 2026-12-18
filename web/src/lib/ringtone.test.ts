import { describe, expect, test } from 'vitest';
import { plan, toneName } from './ringtone';

describe('Sonneries intégrées', () => {
  test('un même numéro donne toujours la même mélodie, deux numéros en donnent deux différentes', () => {
    expect(plan(37)).toEqual(plan(37));
    const seen = new Set(Array.from({ length: 300 }, (_, i) => JSON.stringify(plan(i + 1).notes.map((n) => Math.round(n.f)))));
    expect(seen.size).toBeGreaterThan(290);
  });
  test('toute mélodie reste jouable : notes audibles, durées positives, boucle plus longue que la mélodie', () => {
    for (const s of [0, 1, 2, 999, 123456, 2 ** 31]) {
      const p = plan(s);
      expect(p.notes.length).toBeGreaterThanOrEqual(2);
      for (const n of p.notes) { expect(n.f).toBeGreaterThan(100); expect(n.f).toBeLessThan(4000); expect(n.len).toBeGreaterThan(0.05); }
      const end = Math.max(...p.notes.map((n) => n.at + n.len));
      expect(p.period).toBeGreaterThan(end);
    }
  });
  test('noms : modèles nommés puis numéros', () => {
    expect(toneName(0)).toBe('Classique');
    expect(toneName(500)).toBe('Sonnerie n°500');
  });
});
