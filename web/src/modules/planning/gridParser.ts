/**
 * Reconnaissance d'un tableau d'emploi du temps (modèle de l'université) à partir de mots positionnés.
 * Les mots viennent d'un PDF (couche texte), d'une image (reconnaissance de texte) ou d'un classeur Excel (cellules).
 * Rien n'est enregistré ici : le résultat est un brouillon que la secrétaire relit et corrige avant publication.
 */

export type Word = { text: string; x0: number; y0: number; x1: number; y1: number };
export type Kind = 'CM' | 'TD' | 'TP' | 'EXAMEN';
export type ParsedBlock = { id: number; day: number; start: number; end: number; subject: string; teacher: string; kind: Kind; note: string; raw: string };
export type ParsedWeek = {
  monday: { y: number; m: number; d: number } | null;   // lundi de la semaine, si une date a été lue
  groupHint: { level: string; program: string } | null; // « L 3 SIL » → L3 / SIL
  blocks: ParsedBlock[];
  days: number;                                          // nombre de colonnes de jours reconnues
  warnings: string[];
};

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MONTHS: Record<string, number> = { jan: 1, janv: 1, fev: 2, feb: 2, mar: 3, avr: 4, apr: 4, mai: 5, may: 5, jun: 6, juin: 6, jul: 7, juil: 7, aou: 8, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const dayIndex = (t: string) => { const n = norm(t); if (n.length < 5) return -1; return DAYS.findIndex((d) => lev(n, d) <= (d.length >= 7 ? 2 : 1)); };
const cx = (w: Word) => (w.x0 + w.x1) / 2, cy = (w: Word) => (w.y0 + w.y1) / 2;
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** « 14-Dec-26 », « 14/12/2026 », « 14 décembre 2026 » → date. */
export function readDate(s: string): { y: number; m: number; d: number } | null {
  const t = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let m = /(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{2,4})/.exec(t);
  if (m) { const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]); return valid(y, Number(m[2]), Number(m[1])); }
  m = /(\d{1,2})\s*[/.\-\s]?\s*([a-z]{3,9})\.?\s*[/.\-\s]?\s*(\d{2,4})/.exec(t);
  if (m) { const mo = MONTHS[m[2]] ?? MONTHS[m[2].slice(0, 4)] ?? MONTHS[m[2].slice(0, 3)]; if (mo) return valid(Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), mo, Number(m[1])); }
  return null;
}
const valid = (y: number, mo: number, d: number) => { const t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { y, m: mo, d } : null; };
/** Ramène une date au lundi de sa semaine. */
export function mondayOfDate(dt: { y: number; m: number; d: number }) {
  const t = new Date(Date.UTC(dt.y, dt.m - 1, dt.d)); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

type Row = { s: number; e: number; y: number; pause: boolean };
const RANGE = /(\d{1,2})\s*[h:H]\s*(\d{2})\s*[-–—a]\s*(\d{1,2})\s*[h:H]\s*(\d{2})/;

/** Regroupe des mots en lignes (même hauteur), triées de haut en bas puis de gauche à droite. */
function toLines(ws: Word[], tol: number) {
  const sorted = [...ws].sort((a, b) => cy(a) - cy(b));
  const lines: Word[][] = [];
  for (const w of sorted) { const l = lines.find((l) => Math.abs(cy(l[0]) - cy(w)) <= tol); if (l) l.push(w); else lines.push([w]); }
  return lines.map((l) => l.sort((a, b) => a.x0 - b.x0)).sort((a, b) => cy(a[0]) - cy(b[0]));
}

const TITLE = /^(?:pr|prof|professeur|dr|docteur|mme|mlle|mr|m|monsieur|madame|ing|ingenieur)\.?\s+\S/i;
function splitBlock(raw: string[]): Pick<ParsedBlock, 'subject' | 'teacher' | 'kind' | 'note'> {
  const note: string[] = [];
  const lines: string[] = [];
  for (let l of raw.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (/^jusqu/i.test(norm(l)) || /^fin$/i.test(l)) { note.push(l); continue; }
    const fin = /\s+FIN\s*$/.exec(l);
    if (fin) { l = l.slice(0, fin.index).trim(); note.push('Fin'); }
    if (l) lines.push(l);
  }
  const noteTail = (l: string) => { const m = /\s+(Jusqu.+)$/i.exec(l); if (m) { note.push(m[1]); return l.slice(0, m.index); } return l; };
  let kind: Kind = 'CM';
  let teacher = '';
  const ti = lines.findIndex((l, i) => i > 0 && TITLE.test(l));
  const subject: string[] = ti > 0 ? lines.slice(0, ti) : lines;
  if (ti > 0) { teacher = noteTail(lines[ti]); note.push(...lines.slice(ti + 1)); }
  let subj = subject.join(' ').trim();
  if (/^examen\b/i.test(norm(subj))) { kind = 'EXAMEN'; subj = subj.replace(/^examens?\s*:?\s*/i, '').trim() || subj; }
  else if (/\btd\b/i.test(subj)) kind = 'TD';
  else if (/\btp\b/i.test(subj)) kind = 'TP';
  return { subject: subj, teacher, kind, note: [...new Set(note)].join(' · ') };
}

export function parseTimetable(words: Word[], opts: { exact?: boolean } = {}): ParsedWeek {
  const warnings: string[] = [];
  const out: ParsedWeek = { monday: null, groupHint: null, blocks: [], days: 0, warnings };
  const ws = words.filter((w) => w.text.trim());
  if (!ws.length) { warnings.push('Aucun texte n’a pu être lu dans le fichier.'); return out; }
  const h0 = median(ws.map((w) => w.y1 - w.y0)) || 10;

  // 1. En-tête des jours : la ligne qui contient le plus de noms de jours différents
  const dayWords = ws.map((w) => ({ w, i: dayIndex(w.text) })).filter((x) => x.i >= 0);
  const bands: { y: number; items: typeof dayWords }[] = [];
  for (const x of dayWords) { const b = bands.find((b) => Math.abs(b.y - cy(x.w)) <= h0 * 1.2); if (b) b.items.push(x); else bands.push({ y: cy(x.w), items: [x] }); }
  const best = bands.sort((a, b) => new Set(b.items.map((x) => x.i)).size - new Set(a.items.map((x) => x.i)).size)[0];
  if (!best || new Set(best.items.map((x) => x.i)).size < 2) { warnings.push('Les jours de la semaine (Lundi, Mardi…) n’ont pas été reconnus : ce fichier ne ressemble pas à un tableau d’emploi du temps.'); return out; }
  const cols = [...new Map(best.items.map((x) => [x.i, x.w])).entries()].sort((a, b) => a[0] - b[0]).map(([i, w]) => ({ i, x: cx(w), w }));
  out.days = cols.length;
  const spacing = cols.length > 1 ? (cols[cols.length - 1].x - cols[0].x) / (cols.length - 1) : 100;
  const edges = cols.map((c, k) => ({ ...c, l: k === 0 ? c.x - spacing / 2 : (cols[k - 1].x + c.x) / 2, r: k === cols.length - 1 ? c.x + spacing / 2 : (c.x + cols[k + 1].x) / 2 }));
  const colOf = (w: Word) => edges.find((e) => cx(w) >= e.l && cx(w) < e.r);
  const headerBottom = Math.max(...best.items.map((x) => x.w.y1));

  // 2. Dates : « Semaine du 14-Dec-26 au … » ou ligne de dates sous les jours
  const above = ws.filter((w) => w.y1 <= headerBottom + h0 * 3);
  const aboveText = toLines(above, h0 * 0.6).map((l) => l.map((w) => w.text).join(' ')).join('\n');
  const sem = /semaine\s+du\s+(.+?)\s+au\b/i.exec(aboveText);
  let first = sem ? readDate(sem[1]) : null;
  if (!first) {
    const under = ws.filter((w) => w.y0 >= headerBottom - 2 && w.y0 <= headerBottom + h0 * 3 && colOf(w) === edges[0]);
    first = readDate(under.map((w) => w.text).join(' '));
  }
  if (first) { const day0 = edges[0].i; const mon = mondayOfDate(first); const t = new Date(Date.UTC(mon.y, mon.m - 1, mon.d)); t.setUTCDate(t.getUTCDate() + (sem ? 0 : day0)); out.monday = mondayOfDate({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }); }
  const gm = /\b([LM])\s*([1-3])\s+([A-Z]{2,8})\b/.exec(aboveText);
  if (gm) out.groupHint = { level: gm[1] + gm[2], program: gm[3] };

  // 3. Lignes d'heures (colonne de gauche)
  const leftEdge = edges[0].l;
  const left = ws.filter((w) => cx(w) < leftEdge && w.y0 > headerBottom - 2);
  const rows: Row[] = [];
  for (const l of toLines(left, h0 * 0.6)) {
    const m = RANGE.exec(l.map((w) => w.text).join(' ').replace(/\s*-\s*/g, '-'));
    if (m) { const s = Number(m[1]) * 60 + Number(m[2]), e = Number(m[3]) * 60 + Number(m[4]); if (e > s) rows.push({ s, e, y: (Math.min(...l.map((w) => w.y0)) + Math.max(...l.map((w) => w.y1))) / 2, pause: false }); }
  }
  rows.sort((a, b) => a.y - b.y);
  if (rows.length < 3) { warnings.push('Les heures (8h00-8h30…) n’ont pas été reconnues dans la colonne de gauche.'); return out; }
  const rowH = median(rows.slice(1).map((r, k) => r.y - rows[k].y)) || h0 * 2;

  // 4. Pauses : mots « Pause » (ou « P A U S E » épelé) dans le corps du tableau
  const body = ws.filter((w) => cx(w) >= leftEdge && w.y0 >= headerBottom - 2);
  const spelled = (ls: Word[]) => norm(ls.map((w) => w.text).join('')).replace(/ /g, '') === 'pause';
  const pauseWords = new Set<Word>();
  for (const l of toLines(body, h0 * 0.6)) {
    if (spelled(l)) l.forEach((w) => pauseWords.add(w));
    else l.forEach((w) => { if (norm(w.text).replace(/ /g, '') === 'pause') pauseWords.add(w); });
  }
  for (const pw of pauseWords) {
    const r = rows.reduce((a, b) => (Math.abs(b.y - cy(pw)) < Math.abs(a.y - cy(pw)) ? b : a));
    if (Math.abs(r.y - cy(pw)) <= rowH * 0.8) r.pause = true;
    if (opts.exact) rows.forEach((x) => { if (x.y >= pw.y0 && x.y <= pw.y1) x.pause = true; });   // cellule « Pause » fusionnée sur plusieurs lignes
  }
  // pauses « implicites » : un trou entre deux lignes d'heures (12h10 → 14h00)
  const isBreak = (k: number) => k > 0 && (rows[k - 1].e !== rows[k].s || rows[k].pause || rows[k - 1].pause);
  const segments: Row[][] = [];
  rows.forEach((r, k) => { if (r.pause) return; if (!segments.length || isBreak(k) || (k > 0 && rows[k - 1].pause)) segments.push([r]); else segments[segments.length - 1].push(r); });

  // 5. Blocs de texte par colonne
  type Cell = { day: number; col: number; words: Word[]; y0: number; y1: number };
  const cells: Cell[] = [];
  const content = body.filter((w) => !pauseWords.has(w) && colOf(w) && !(RANGE.test(w.text) && cx(w) < leftEdge));
  if (opts.exact) {
    for (const w of content) { const c = colOf(w)!; cells.push({ day: c.i, col: edges.indexOf(c), words: [w], y0: w.y0, y1: w.y1 }); }
  } else {
    for (const c of edges) {
      const lines = toLines(content.filter((w) => colOf(w) === c), h0 * 0.6);
      let cur: Word[][] = [];
      const lineH = median(lines.map((l) => Math.max(...l.map((w) => w.y1)) - Math.min(...l.map((w) => w.y0)))) || h0;
      const flush = () => { if (cur.length) cells.push({ day: c.i, col: edges.indexOf(c), words: cur.flat(), y0: Math.min(...cur.flat().map((w) => w.y0)), y1: Math.max(...cur.flat().map((w) => w.y1)) }); cur = []; };
      for (const l of lines) {
        const prev = cur[cur.length - 1];
        const gap = prev ? Math.min(...l.map((w) => w.y0)) - Math.max(...prev.map((w) => w.y1)) : 0;
        const segOf = (ln: Word[]) => segments.findIndex((s) => cy(ln[0]) >= s[0].y - rowH / 2 && cy(ln[0]) <= s[s.length - 1].y + rowH / 2);
        if (prev && (gap > lineH * 0.9 || segOf(prev) !== segOf(l))) flush();
        cur.push(l);
      }
      flush();
    }
  }

  // 6. Heures de chaque bloc
  const withTimes: { cell: Cell; start: number; end: number }[] = [];
  if (opts.exact) {
    for (const cell of cells) {
      const inside = rows.filter((r) => !r.pause && r.y >= cell.y0 - 1 && r.y <= cell.y1 + 1);
      if (inside.length) {
        let start = Math.min(...inside.map((r) => r.s)), end = Math.max(...inside.map((r) => r.e));
        const k0 = rows.indexOf(inside[0]), k1 = rows.indexOf(inside[inside.length - 1]);
        // la cellule déborde sur une plage sans ligne d'heure (ex. midi) : elle commence / finit aux heures voisines
        if (k0 > 0 && cell.y0 < inside[0].y - rowH / 2 - 1 && !rows[k0 - 1].pause) start = rows[k0 - 1].e;
        if (k1 < rows.length - 1 && cell.y1 > inside[inside.length - 1].y + rowH / 2 + 1 && !rows[k1 + 1].pause) end = rows[k1 + 1].s;
        withTimes.push({ cell, start, end });
      }
      else warnings.push(`Texte hors des heures du tableau ignoré : « ${cell.words.map((w) => w.text).join(' ').slice(0, 40)} »`);
    }
  } else {
    for (const c of edges) {
      for (const [si, seg] of segments.entries()) {
        const inSeg = cells.filter((x) => x.col === edges.indexOf(c) && (() => { const yc = (x.y0 + x.y1) / 2; return yc >= seg[0].y - rowH / 2 && yc <= seg[seg.length - 1].y + rowH / 2; })())
          .sort((a, b) => a.y0 - b.y0);
        void si;
        inSeg.forEach((cell, k) => {
          const top = seg[0].y - rowH / 2, bottom = seg[seg.length - 1].y + rowH / 2;
          const bound = (yy: number) => seg.reduce((a, b) => (Math.abs(b.y - rowH / 2 - yy) < Math.abs(a.y - rowH / 2 - yy) ? b : a));
          const yStart = k === 0 ? top : ((inSeg[k - 1].y0 + inSeg[k - 1].y1) / 2 + (cell.y0 + cell.y1) / 2) / 2;
          const yEnd = k === inSeg.length - 1 ? bottom : ((cell.y0 + cell.y1) / 2 + (inSeg[k + 1].y0 + inSeg[k + 1].y1) / 2) / 2;
          const start = k === 0 ? seg[0].s : bound(yStart).s;
          const lastRow = seg.reduce((a, b) => (Math.abs(b.y + rowH / 2 - yEnd) < Math.abs(a.y + rowH / 2 - yEnd) ? b : a));
          const end = k === inSeg.length - 1 ? seg[seg.length - 1].e : lastRow.e;
          if (end > start) withTimes.push({ cell, start, end });
        });
      }
    }
  }

  // 7. Texte → matière / enseignant / type / remarque
  let id = 1;
  for (const { cell, start, end } of withTimes) {
    const lines = opts.exact
      ? cell.words.flatMap((w) => w.text.split('\n'))
      : toLines(cell.words, h0 * 0.6).map((l) => l.map((w) => w.text).join(' '));
    const f = splitBlock(lines);
    if (!f.subject) continue;
    out.blocks.push({ id: id++, day: cell.day, start, end, ...f, raw: lines.join(' ') });
  }
  out.blocks.sort((a, b) => a.day - b.day || a.start - b.start);
  if (!out.blocks.length) warnings.push('Aucun créneau n’a été reconnu dans le tableau.');
  if (!out.monday) warnings.push('Les dates de la semaine n’ont pas été lues : indiquez le lundi.');
  return out;
}
