import { describe, expect, test } from 'vitest';
import { accentProblem, contrast } from './accent';

describe('Couleur principale : mêmes règles de contraste que le serveur', () => {
  test('contraste WCAG : noir sur blanc = 21:1, blanc sur blanc = 1:1', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
  test('le bleu marial de l’UJA est accepté', () => expect(accentProblem('#1F5FD1')).toBeNull());
  test('une couleur trop claire pour du texte blanc est refusée', () => expect(accentProblem('#FFD700')).toMatch(/Trop clair/));
  test('un format invalide est refusé', () => {
    expect(accentProblem('bleu')).toMatch(/Format/);
    expect(accentProblem('#12345')).toMatch(/Format/);
  });
});
