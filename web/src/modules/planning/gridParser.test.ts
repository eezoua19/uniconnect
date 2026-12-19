import { describe, expect, it } from 'vitest';
import { parseTimetable, readDate, mondayOfDate, type Word } from './gridParser';

// Reproduction du modèle de l'université (semaine du 14 au 19 décembre 2026) : mêmes lignes d'heures, mêmes pauses, mêmes textes.
const ROWS: [string, number][] = [['8h00-8h30', 30], ['8h30-9h00', 30], ['9h00-9h30', 30], ['9h30-9h50', 30], ['9h50-10h20', 30], ['10h20-11h00', 30], ['11h00-11h30', 30], ['11h30-12h10', 30], ['', 30],
  ['14h00-14h30', 30], ['14h30-15h00', 30], ['15h00-15h30', 30], ['15h30-16h00', 30], ['16h00-16h30', 30], ['16h30-17h00', 30]];
const TOP = 80;
const rowTop = (i: number) => TOP + i * 30;
const COLX = (d: number) => 140 + d * 140;
const word = (text: string, cx: number, cy: number): Word => ({ text, x0: cx - text.length * 3, x1: cx + text.length * 3, y0: cy - 6, y1: cy + 6 });
function cell(day: number, from: number, to: number, lines: string[]): Word[] {
  const mid = (rowTop(from) + rowTop(to + 1)) / 2;
  return lines.flatMap((l, k) => l.split(' ').map((t, j, a) => word(t, COLX(day) + (j - (a.length - 1) / 2) * 40, mid + (k - (lines.length - 1) / 2) * 14)));
}
function model(): Word[] {
  const w: Word[] = [];
  w.push(...'L 3 SIL'.split(' ').map((t, i) => word(t, 20 + i * 14, 10)), ...'Semaine du 14-Dec-26 au 19-Dec-26'.split(' ').map((t, i) => word(t, 300 + i * 70, 10)));
  ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'].forEach((d, i) => { w.push(word(d, COLX(i), 40)); w.push(word(`${14 + i}-Dec-26`, COLX(i), 62)); });
  ROWS.forEach(([lab], i) => { if (lab) w.push(word(lab, 30, rowTop(i) + 15)); });
  w.push(word('Pause', COLX(2), rowTop(4) + 15), ...'P A U S E'.split(' ').map((t, i) => word(t, COLX(0) + i * 10, rowTop(8) + 15)));
  w.push(...cell(0, 0, 3, ['Introduction', 'Datawarehouse et', 'Business Intelligence', 'Pr BROU P.']), ...cell(0, 5, 7, ['Introduction', 'Datawarehouse et', 'Business Intelligence', 'Pr BROU P. FIN']));
  w.push(...cell(1, 0, 3, ['Examen :', '2nde session', 'Anglais 5']), ...cell(1, 5, 7, ['Entrepreneuriat', 'Dr VALLÉE Linda', 'Jusqu\'à 13h FIN']));
  w.push(...cell(2, 0, 3, ['Examen :', 'Introduction au', 'Big-Data']), ...cell(2, 5, 7, ['Devoirs et Travaux de', 'groupe']), ...cell(2, 9, 14, ['Langue et', 'activités', 'extra-académiques']));
  w.push(...cell(3, 0, 3, ['Devoirs et Travaux de', 'groupe']), ...cell(3, 5, 7, ['Atelier de Stage', 'Mme DEMBELE']), ...cell(3, 9, 14, ['Devoirs et Travaux de', 'groupe']));
  w.push(...cell(0, 9, 14, ['Projet Tuteuré 4', 'Ing. OULOBY']), ...cell(1, 9, 14, ['Devoirs et Travaux de', 'groupe']));
  return w;
}
const hm = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

describe('lecture d’un tableau d’emploi du temps', () => {
  const r = parseTimetable(model());
  const find = (day: number, start: string) => r.blocks.find((b) => b.day === day && hm(b.start) === start);

  it('reconnaît les six jours, la semaine et le groupe', () => {
    expect(r.days).toBe(6);
    expect(r.monday).toEqual({ y: 2026, m: 12, d: 14 });
    expect(r.groupHint).toEqual({ level: 'L3', program: 'SIL' });
    expect(r.warnings).toEqual([]);
  });
  it('découpe la matinée de lundi en deux cours séparés par la pause', () => {
    const a = find(0, '8h00')!, b = find(0, '10h20')!;
    expect([hm(a.end), a.subject, a.teacher]).toEqual(['9h50', 'Introduction Datawarehouse et Business Intelligence', 'Pr BROU P.']);
    expect([hm(b.end), b.note]).toEqual(['12h10', 'Fin']);
  });
  it('reconnaît les examens, l’enseignant et la remarque « jusqu’à 13h »', () => {
    expect(find(1, '8h00')).toMatchObject({ kind: 'EXAMEN', subject: '2nde session Anglais 5' });
    expect(find(2, '8h00')).toMatchObject({ kind: 'EXAMEN', subject: 'Introduction au Big-Data' });
    expect(find(1, '10h20')).toMatchObject({ subject: 'Entrepreneuriat', teacher: 'Dr VALLÉE Linda', note: expect.stringContaining('13h') });
  });
  it('place l’après-midi de 14h00 à 17h00 et lit les autres activités', () => {
    expect(find(0, '14h00')).toMatchObject({ end: 17 * 60, subject: 'Projet Tuteuré 4', teacher: 'Ing. OULOBY' });
    expect(find(3, '10h20')).toMatchObject({ subject: 'Atelier de Stage', teacher: 'Mme DEMBELE' });
    expect(find(1, '14h00')?.subject).toBe('Devoirs et Travaux de groupe');
    expect(find(2, '14h00')?.subject).toBe('Langue et activités extra-académiques');
  });
  it('ne crée aucun créneau pour les pauses', () => {
    expect(r.blocks.some((b) => /pause/i.test(b.subject))).toBe(false);
    expect(r.blocks).toHaveLength(12);
  });
  it('refuse poliment un document qui n’est pas un tableau', () => {
    const x = parseTimetable([word('Bonjour', 50, 50), word('tout', 100, 50), word('le', 150, 50), word('monde', 200, 50)]);
    expect(x.blocks).toEqual([]);
    expect(x.warnings[0]).toMatch(/jours de la semaine/);
  });
});

describe('dates', () => {
  it('lit les formats du modèle et ceux d’Excel', () => {
    expect(readDate('14-Dec-26')).toEqual({ y: 2026, m: 12, d: 14 });
    expect(readDate('14/12/2026')).toEqual({ y: 2026, m: 12, d: 14 });
    expect(readDate('14 décembre 2026')).toEqual({ y: 2026, m: 12, d: 14 });
    expect(readDate('31/02/2026')).toBeNull();
  });
  it('ramène une date au lundi', () => { expect(mondayOfDate({ y: 2026, m: 12, d: 17 })).toEqual({ y: 2026, m: 12, d: 14 }); });
});

describe('classeur Excel (cellules fusionnées, positions exactes)', () => {
  const box = (text: string, day: number, top: number, bottom: number): Word => ({ text, x0: COLX(day) - 70, x1: COLX(day) + 70, y0: top, y1: bottom });
  const cellBox = (day: number, a: number, b: number, lines: string[]) => box(lines.join('\n'), day, rowTop(a), rowTop(b + 1));
  const words: Word[] = [
    { text: 'Semaine du 14-Dec-26 au 19-Dec-26', x0: 70, x1: 400, y0: 0, y1: 20 },
    ...['Lundi', 'Mardi', 'Mercredi'].map((d, i) => box(d, i, 30, 50)),
    ...ROWS.map(([lab], i): Word | null => (lab ? { text: lab, x0: 0, x1: 60, y0: rowTop(i), y1: rowTop(i + 1) } : null)).filter((x): x is Word => !!x),
    box('Pause', 0, rowTop(4), rowTop(5)), box('P A U S E', 1, rowTop(8), rowTop(9)),
    cellBox(0, 0, 3, ['Introduction Datawarehouse', 'Pr BROU P.']), cellBox(0, 5, 7, ['Introduction Datawarehouse', 'Pr BROU P.  FIN']),
    box('Langue et activités extra-académiques', 2, rowTop(8), rowTop(15)),       // commence dans la plage du midi
    { text: '#VALUE!', x0: 0, x1: 60, y0: 0, y1: 20 },
  ];
  const r = parseTimetable(words, { exact: true });
  it('donne les heures exactes des cellules, y compris celles qui commencent à midi', () => {
    expect(r.monday).toEqual({ y: 2026, m: 12, d: 14 });
    const lundi = r.blocks.filter((b) => b.day === 0).map((b) => [hm(b.start), hm(b.end), b.subject]);
    expect(lundi).toEqual([['8h00', '9h50', 'Introduction Datawarehouse'], ['10h20', '12h10', 'Introduction Datawarehouse']]);
    const mer = r.blocks.find((b) => b.day === 2)!;
    expect([hm(mer.start), hm(mer.end)]).toEqual(['12h10', '17h00']);
    expect(r.blocks.some((b) => /#|pause/i.test(b.subject))).toBe(false);
  });
});
