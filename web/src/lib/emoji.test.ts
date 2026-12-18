import { describe, expect, test } from 'vitest';
import { loadEmojis } from './emoji';

describe('Catalogue d’emojis', () => {
  test('catégories complètes, sans doublon, drapeaux compris (sans canvas, tout est proposé)', () => {
    const cats = loadEmojis();
    expect(cats.map((c) => c.id)).toEqual(['visages', 'personnes', 'nature', 'nourriture', 'activites', 'voyages', 'objets', 'symboles', 'drapeaux']);
    const all = cats.flatMap((c) => c.items);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThan(1200);
    expect(cats.find((c) => c.id === 'drapeaux')!.items).toContain('🇨🇮');
    expect(all).toContain('😀\uFE0F');
  });
});
