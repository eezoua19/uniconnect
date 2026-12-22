import { describe, expect, test } from 'vitest';
import { buildCrossword, buildWordSearch, gridWord, hangmanLost, hangmanMask, hangmanPoints, hangmanWon, line, matchSelection, orderCorrect, quizMax, quizPoints, scramble } from './logic';

const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const TERMS = ['ALGORITHME', 'VARIABLE', 'BOUCLE', 'FONCTION', 'COMPILATEUR', 'BINAIRE', 'PIXEL', 'REQUETE', 'JOINTURE', 'INDEX', 'TABLE', 'ROUTEUR'];

describe('Mots', () => {
  test('mot de grille : sans accents ni signes, longueur bornée', () => {
    expect(gridWord('Requête')).toBe('REQUETE'); expect(gridWord('Pare-feu')).toBe('PAREFEU'); expect(gridWord('Un')).toBeNull(); expect(gridWord('Anticonstitutionnellement')).toBeNull();
  });
});

describe('Quiz', () => {
  test('points : 100 puis bonus de série plafonné', () => {
    expect([0, 1, 2, 3, 4, 9].map(quizPoints)).toEqual([100, 110, 120, 130, 140, 140]);
    expect(quizMax(5)).toBe(100 + 110 + 120 + 130 + 140);
  });
});

describe('Pendu', () => {
  test('masque, victoire, défaite et points', () => {
    const s = { word: 'BOUCLE', guessed: ['B', 'O'] };
    expect(hangmanMask(s)).toEqual(['B', 'O', '_', '_', '_', '_']);
    expect(hangmanWon({ word: 'BOUCLE', guessed: [...'BOUCLE'] })).toBe(true);
    expect(hangmanPoints({ word: 'BOUCLE', guessed: [...'BOUCLE', 'Z', 'X'] })).toBe(80);
    expect(hangmanLost({ word: 'BOUCLE', guessed: [...'ZXWQKJY'] })).toBe(true);
    expect(hangmanPoints({ word: 'BOUCLE', guessed: [...'ZXWQKJY'] })).toBe(0);
  });
});

describe('Remettre dans l’ordre', () => {
  test('le mélange ne rend jamais l’ordre d’origine', () => {
    for (let s = 1; s < 60; s++) { const a = ['a', 'b', 'c', 'd']; expect(scramble(a, seeded(s))).not.toEqual(a); }
    expect(scramble(['x'])).toEqual(['x']);
  });
  test('compte les étapes bien placées', () => { expect(orderCorrect(['a', 'c', 'b'], ['a', 'b', 'c'])).toBe(1); });
});

describe('Mots mêlés', () => {
  test('chaque mot posé se lit vraiment dans la grille, dans les limites', () => {
    for (let s = 1; s <= 25; s++) {
      const ws = buildWordSearch(TERMS.slice(0, 8).map((w) => ({ word: w, display: w })), seeded(s));
      expect(ws.words.length).toBeGreaterThanOrEqual(7);
      for (const p of ws.words) {
        expect(p.cells.map(([r, c]) => ws.grid[r][c]).join('')).toBe(p.word);
        for (const [r, c] of p.cells) { expect(r).toBeGreaterThanOrEqual(0); expect(r).toBeLessThan(ws.size); expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThan(ws.size); }
      }
      expect(ws.grid.flat().every((x) => /^[A-Z]$/.test(x))).toBe(true);
    }
  });
  test('sélection : cases alignées, mot reconnu dans les deux sens, désalignement refusé', () => {
    const ws = buildWordSearch([{ word: 'BOUCLE', display: 'Boucle' }], seeded(3));
    const p = ws.words[0], a = p.cells[0], b = p.cells[p.cells.length - 1];
    expect(matchSelection(line(a, b)!, ws.words)?.word).toBe('BOUCLE');
    expect(matchSelection(line(b, a)!, ws.words)?.word).toBe('BOUCLE');
    expect(line([0, 0], [1, 2])).toBeNull();
    expect(matchSelection(line(a, p.cells[2])!, ws.words)).toBeUndefined();
  });
});

describe('Mots croisés', () => {
  const entries = TERMS.map((w) => ({ word: w, clue: `Indice ${w}` }));
  test('la grille est cohérente : tout mot de deux lettres ou plus est une définition, rien ne déborde', () => {
    for (let s = 1; s <= 40; s++) {
      const cw = buildCrossword(entries, seeded(s));
      expect(cw.entries.length).toBeGreaterThanOrEqual(6);
      const at = (r: number, c: number) => cw.cells.get(`${r},${c}`);
      for (const e of cw.entries) {
        const letters = [...e.word].map((_, i) => at(e.row + (e.across ? 0 : i), e.col + (e.across ? i : 0)));
        expect(letters.join('')).toBe(e.word);
      }
      // toute suite de lettres alignées (≥ 2) correspond exactement à un mot de la liste
      const runs: { across: boolean; row: number; col: number; len: number }[] = [];
      for (let r = 0; r < cw.height; r++) for (let c = 0; c < cw.width; c++) {
        if (at(r, c) && !at(r, c - 1) && at(r, c + 1)) { let n = 0; while (at(r, c + n)) n++; runs.push({ across: true, row: r, col: c, len: n }); }
        if (at(r, c) && !at(r - 1, c) && at(r + 1, c)) { let n = 0; while (at(r + n, c)) n++; runs.push({ across: false, row: r, col: c, len: n }); }
      }
      expect(runs.length).toBe(cw.entries.length);
      for (const run of runs) expect(cw.entries.some((e) => e.across === run.across && e.row === run.row && e.col === run.col && e.word.length === run.len)).toBe(true);
      expect(cw.entries.map((e) => e.n)).toEqual(cw.entries.map((_, i) => i + 1));
      expect(cw.skipped.length + cw.entries.length).toBe(entries.length);
    }
  });
  test('un seul mot : grille d’une ligne', () => {
    const cw = buildCrossword([{ word: 'TABLE', clue: 'x' }], seeded(1));
    expect([cw.width, cw.height, cw.entries.length]).toEqual([5, 1, 1]);
  });
});
