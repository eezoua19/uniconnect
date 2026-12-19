/**
 * Lecture d'un classeur Excel (.xlsx) sans bibliothèque de tableur : un .xlsx est une archive ZIP de fichiers XML.
 * On en tire, pour chaque feuille, des cellules positionnées (colonnes, lignes, cellules fusionnées) que le lecteur de tableau comprend.
 * Les formules ne sont jamais évaluées : on lit seulement la valeur enregistrée.
 */
import { unzipSync } from 'fflate';
import type { Word } from './gridParser';

export type Sheet = { name: string; words: Word[] };
const MAX_ENTRY = 25 * 1024 * 1024;   // protection contre les archives piégées (décompression démesurée)
const MONTHS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];

const xml = (b: Uint8Array | undefined) => (b ? new DOMParser().parseFromString(new TextDecoder().decode(b), 'application/xml') : null);
const els = (n: ParentNode | null, tag: string) => (n ? Array.from(n.querySelectorAll(tag)) : []);
const colNum = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const rowNum = (ref: string) => Number(ref.replace(/\D+/g, ''));
const text = (n: Element) => els(n, 't').map((t) => t.textContent ?? '').join('');
const attr = (n: Element, a: string) => n.getAttribute(a) ?? '';

/** Numéro de série Excel → « 14/12/2026 » (le lecteur de tableau comprend ce format). */
function serialToDate(v: number) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400_000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
void MONTHS;

export function readXlsx(buf: ArrayBuffer): Sheet[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buf), { filter: (f) => { if (f.originalSize > MAX_ENTRY) throw new Error('trop volumineux'); return /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(f.name); } });
  } catch { throw new Error('Ce fichier n’est pas un classeur Excel (.xlsx) valide.'); }
  const wb = xml(files['xl/workbook.xml']);
  if (!wb) throw new Error('Ce fichier n’est pas un classeur Excel (.xlsx) valide.');
  const rels = new Map(els(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship').map((r) => [attr(r, 'Id'), attr(r, 'Target')]));
  const shared = els(xml(files['xl/sharedStrings.xml']), 'si').map(text);

  // styles : quelles cellules sont des dates ?
  const st = xml(files['xl/styles.xml']);
  const customDate = new Set(els(st, 'numFmt').filter((n) => /[dmy]/i.test(attr(n, 'formatCode').replace(/"[^"]*"|\[[^\]]*\]/g, ''))).map((n) => Number(attr(n, 'numFmtId'))));
  const isDateFmt = (id: number) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || customDate.has(id);
  const xfs = els(st?.querySelector('cellXfs') ?? null, 'xf').map((x) => Number(attr(x, 'numFmtId')));

  const out: Sheet[] = [];
  for (const s of els(wb, 'sheet').slice(0, 12)) {
    const target = rels.get(s.getAttribute('r:id') ?? '') ?? '';
    const data = files[`xl/${target.replace(/^\/?(xl\/)?/, '')}`];
    const sh = xml(data);
    if (!sh) continue;
    // largeurs de colonnes et hauteurs de lignes
    const widths = new Map<number, number>();
    for (const c of els(sh, 'cols > col')) { const w = attr(c, 'hidden') === '1' ? 0 : Number(attr(c, 'width') || 8.43) * 7; for (let i = Number(attr(c, 'min')); i <= Math.min(Number(attr(c, 'max')), 200); i++) widths.set(i, w); }
    const heights = new Map<number, number>();
    const cells = new Map<string, { r: number; c: number; v: string }>();
    for (const row of els(sh, 'sheetData > row')) {
      const r = Number(attr(row, 'r'));
      heights.set(r, attr(row, 'hidden') === '1' ? 0 : Number(attr(row, 'ht') || 15) * 1.33);
      for (const c of els(row, 'c')) {
        const ref = attr(c, 'r'), t = attr(c, 't'), v = c.querySelector('v')?.textContent ?? '';
        let value = '';
        if (t === 's') value = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') value = text(c);
        else if (t === 'str') value = v;
        else if (t === 'e' || t === 'b') value = '';
        else if (v !== '' && isDateFmt(xfs[Number(attr(c, 's'))] ?? 0)) value = serialToDate(Number(v));
        else value = v;
        value = value.replace(/\r/g, '').trim();
        if (value && !value.startsWith('#')) cells.set(ref, { r: rowNum(ref), c: colNum(ref), v: value });
      }
    }
    const merges = new Map<string, { r2: number; c2: number }>();
    const covered = new Set<string>();
    for (const m of els(sh, 'mergeCell')) {
      const [a, b] = attr(m, 'ref').split(':'); if (!b) continue;
      const r1 = rowNum(a), c1 = colNum(a), r2 = rowNum(b), c2 = colNum(b);
      merges.set(`${r1},${c1}`, { r2, c2 });
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(`${r},${c}`);
    }
    const maxR = Math.min(Math.max(0, ...[...cells.values()].map((x) => x.r), ...[...merges.values()].map((x) => x.r2)), 300);
    const maxC = Math.min(Math.max(0, ...[...cells.values()].map((x) => x.c), ...[...merges.values()].map((x) => x.c2)), 80);
    const xs = [0], ys = [0];
    for (let c = 1; c <= maxC; c++) xs.push(xs[c - 1] + (widths.get(c) ?? 8.43 * 7));
    for (let r = 1; r <= maxR; r++) ys.push(ys[r - 1] + (heights.get(r) ?? 15 * 1.33));
    const words: Word[] = [];
    for (const cell of cells.values()) {
      if (cell.r > maxR || cell.c > maxC || covered.has(`${cell.r},${cell.c}`)) continue;
      const m = merges.get(`${cell.r},${cell.c}`);
      words.push({ text: cell.v, x0: xs[cell.c - 1], x1: xs[m?.c2 ?? cell.c], y0: ys[cell.r - 1], y1: ys[m?.r2 ?? cell.r] });
    }
    if (words.length) out.push({ name: attr(s, 'name'), words });
  }
  return out;
}
