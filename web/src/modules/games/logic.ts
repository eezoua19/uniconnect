/** Logique pure des jeux (sans affichage) : testée à part. */

export const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Mot réduit à des lettres A–Z (pour grilles et pendu) ; null s'il n'en reste pas assez. */
export function gridWord(term: string, min = 4, max = 12): string | null {
  const w = norm(term).replace(/[^a-z]/g, '').toUpperCase();
  return w.length >= min && w.length <= max ? w : null;
}

export type Rnd = () => number;
export function shuffled<T>(list: readonly T[], rnd: Rnd = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ── Points du quiz : 100 par bonne réponse, + 10 par bonne réponse consécutive précédente (au plus 40) ──
export const quizPoints = (streakBefore: number) => 100 + Math.min(streakBefore, 4) * 10;
export const quizMax = (n: number) => Array.from({ length: n }, (_, i) => quizPoints(i)).reduce((a, b) => a + b, 0);

// ── Pendu ──
export const HANGMAN_LIVES = 7;
export interface HangmanState { word: string; guessed: string[] }
export const hangmanWrong = (s: HangmanState) => s.guessed.filter((l) => !s.word.includes(l)).length;
export const hangmanWon = (s: HangmanState) => [...s.word].every((l) => s.guessed.includes(l));
export const hangmanLost = (s: HangmanState) => hangmanWrong(s) >= HANGMAN_LIVES;
export const hangmanMask = (s: HangmanState) => [...s.word].map((l) => (s.guessed.includes(l) ? l : '_'));
export const hangmanPoints = (s: HangmanState) => (hangmanWon(s) ? Math.max(30, 100 - hangmanWrong(s) * 10) : 0);

// ── Remettre dans l'ordre ──
/** Mélange qui ne rend jamais l'ordre d'origine (sinon le joueur n'aurait rien à faire). */
export function scramble<T>(list: readonly T[], rnd: Rnd = Math.random): T[] {
  if (list.length < 2) return [...list];
  for (let i = 0; i < 20; i++) { const s = shuffled(list, rnd); if (s.some((x, k) => x !== list[k])) return s; }
  return [...list.slice(1), list[0]];
}
/** Nombre d'étapes à la bonne place. */
export const orderCorrect = (given: readonly string[], truth: readonly string[]) => given.filter((s, i) => s === truth[i]).length;

// ── Mots mêlés ──
export interface Placed { word: string; display: string; cells: [number, number][] }
const DIRS: [number, number][] = [[0, 1], [1, 0], [1, 1], [-1, 1]];
export function buildWordSearch(entries: { word: string; display: string }[], rnd: Rnd = Math.random) {
  const longest = Math.max(4, ...entries.map((e) => e.word.length));
  const size = Math.min(14, Math.max(10, longest + 2));
  const grid: string[][] = Array.from({ length: size }, () => Array(size).fill(''));
  const placed: Placed[] = [];
  for (const e of [...entries].sort((a, b) => b.word.length - a.word.length)) {
    let done = false;
    for (let t = 0; t < 300 && !done; t++) {
      const [dr, dc] = DIRS[Math.floor(rnd() * DIRS.length)];
      const r0 = Math.floor(rnd() * size), c0 = Math.floor(rnd() * size);
      const r1 = r0 + dr * (e.word.length - 1), c1 = c0 + dc * (e.word.length - 1);
      if (r1 < 0 || r1 >= size || c1 < 0 || c1 >= size) continue;
      const cells: [number, number][] = [...e.word].map((_, i) => [r0 + dr * i, c0 + dc * i]);
      if (!cells.every(([r, c], i) => grid[r][c] === '' || grid[r][c] === e.word[i])) continue;
      cells.forEach(([r, c], i) => { grid[r][c] = e.word[i]; });
      placed.push({ word: e.word, display: e.display, cells }); done = true;
    }
  }
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const row of grid) for (let c = 0; c < size; c++) if (!row[c]) row[c] = letters[Math.floor(rnd() * letters.length)];
  return { size, grid, words: placed };
}
/** Cases alignées entre deux cases (dans une des 8 directions) ; null si elles ne sont pas alignées. */
export function line(a: [number, number], b: [number, number]): [number, number][] | null {
  const dr = b[0] - a[0], dc = b[1] - a[1];
  if (!(dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc))) return null;
  const n = Math.max(Math.abs(dr), Math.abs(dc));
  return Array.from({ length: n + 1 }, (_, i) => [a[0] + Math.sign(dr) * i, a[1] + Math.sign(dc) * i] as [number, number]);
}
/** Mot désigné par une sélection (dans un sens ou dans l'autre) ; undefined si ce n'est aucun mot de la liste. */
export function matchSelection(sel: [number, number][], words: Placed[]) {
  const key = (cells: [number, number][]) => cells.map((c) => c.join(',')).join(';');
  const fwd = key(sel), rev = key([...sel].reverse());
  return words.find((w) => { const k = key(w.cells); return k === fwd || k === rev; });
}

// ── Mots croisés ──
export interface CwEntry { n: number; word: string; clue: string; row: number; col: number; across: boolean }
export function buildCrossword(input: { word: string; clue: string }[], rnd: Rnd = Math.random) {
  const cells = new Map<string, string>();
  const k = (r: number, c: number): string => `${r},${c}`;
  const placed: { word: string; clue: string; row: number; col: number; across: boolean }[] = [];
  const fits = (w: string, r: number, c: number, across: boolean) => {
    const dr = across ? 0 : 1, dc = across ? 1 : 0;
    if (cells.has(k(r - dr, c - dc)) || cells.has(k(r + dr * w.length, c + dc * w.length))) return false;   // le mot ne touche pas un autre bout à bout
    let crossings = 0;
    for (let i = 0; i < w.length; i++) {
      const rr = r + dr * i, cc = c + dc * i, have = cells.get(k(rr, cc));
      if (have !== undefined) { if (have !== w[i]) return false; crossings++; continue; }
      if (cells.has(k(rr + dc, cc + dr)) || cells.has(k(rr - dc, cc - dr))) return false;   // pas de lettres collées sur les côtés
    }
    return crossings > 0 || placed.length === 0;
  };
  const put = (e: { word: string; clue: string }, r: number, c: number, across: boolean) => {
    for (let i = 0; i < e.word.length; i++) cells.set(k(r + (across ? 0 : i), c + (across ? i : 0)), e.word[i]);
    placed.push({ ...e, row: r, col: c, across });
  };
  const todo = [...input].sort((a, b) => b.word.length - a.word.length);
  if (todo.length) { const first = todo.shift()!; put(first, 0, 0, true); }
  for (let pass = 0; pass < 3 && todo.length; pass++) {
    for (const e of [...todo]) {
      const options: [number, number, boolean][] = [];
      for (const p of placed) for (let i = 0; i < p.word.length; i++) for (let j = 0; j < e.word.length; j++) {
        if (p.word[i] !== e.word[j]) continue;
        const across = !p.across;
        const r = across ? p.row + (p.across ? 0 : i) : p.row + (p.across ? 0 : i) - j;
        const c = across ? p.col + (p.across ? i : 0) - j : p.col + (p.across ? i : 0);
        options.push([r, c, across]);
      }
      for (const [r, c, across] of shuffled(options, rnd)) if (fits(e.word, r, c, across)) { put(e, r, c, across); todo.splice(todo.indexOf(e), 1); break; }
    }
  }
  const rows = [...cells.keys()].map((s) => Number(s.split(',')[0])), cols = [...cells.keys()].map((s) => Number(s.split(',')[1]));
  const r0 = Math.min(...rows), c0 = Math.min(...cols);
  const entries: CwEntry[] = placed.map((p) => ({ ...p, row: p.row - r0, col: p.col - c0, n: 0 }))
    .sort((a, b) => a.row - b.row || a.col - b.col).map((e, i) => ({ ...e, n: i + 1 }));
  const grid = new Map<string, string>(); for (const [key, v] of cells) { const [r, c] = key.split(',').map(Number); grid.set(k(r - r0, c - c0), v); }
  return { height: Math.max(...rows) - r0 + 1, width: Math.max(...cols) - c0 + 1, cells: grid, entries, skipped: todo.map((t) => t.word) };
}
