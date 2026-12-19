// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readXlsx } from './readXlsx';
import { parseTimetable } from './gridParser';

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
/** Fabrique un vrai fichier .xlsx minimal : chaînes partagées, cellules fusionnées, colonnes et lignes dimensionnées, une date Excel. */
function workbook(): ArrayBuffer {
  const strings = ['Semaine du 14-Dec-26 au 19-Dec-26', 'Lundi', 'Mardi', '8h00-8h30', '8h30-9h00', '9h00-9h30', '9h30-10h00', '10h00-10h30', '10h30-11h00', 'Intro Big-Data', 'Pr BROU P.', 'Pause', '#VALUE!'];
  const s = (i: number) => `t="s"><v>${i}</v>`;
  const c = (ref: string, i: number) => `<c r="${ref}" ${s(i)}</c>`;
  const rows = [
    `<row r="1" ht="20">${c('B1', 0)}</row>`,
    `<row r="2" ht="20">${c('C2', 1)}${c('D2', 2)}</row>`,
    `<row r="3" ht="20"><c r="C3" s="1"><v>46370</v></c></row>`,   // 14/12/2026 (série Excel)
    `<row r="4" ht="20">${c('B4', 3)}${c('C4', 9)}</row>`,
    `<row r="5" ht="20">${c('B5', 4)}</row>`,
    `<row r="6" ht="20">${c('B6', 5)}</row>`,
    `<row r="7" ht="20">${c('B7', 6)}${c('C7', 12)}</row>`,
    `<row r="8" ht="20">${c('B8', 7)}</row>`,
    `<row r="9" ht="20">${c('B9', 8)}${c('D9', 11)}</row>`,
  ].join('');
  const sheet = `<?xml version="1.0"?><worksheet ${NS}><cols><col min="1" max="1" width="4"/><col min="2" max="2" width="12"/><col min="3" max="4" width="20"/></cols><sheetData>${rows}</sheetData><mergeCells count="1"><mergeCell ref="C4:C6"/></mergeCells></worksheet>`;
  const files = {
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="L3 SIL" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/sharedStrings.xml': strToU8(`<?xml version="1.0"?><sst ${NS}>${strings.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`),
    'xl/styles.xml': strToU8(`<?xml version="1.0"?><styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'docProps/app.xml': strToU8('<x/>'),
  };
  const z = zipSync(files);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}

describe('lecture d’un classeur .xlsx', () => {
  const sheets = readXlsx(workbook());
  const words = sheets[0].words;

  it('lit la feuille, les chaînes partagées, la date Excel, et ignore les erreurs de formule', () => {
    expect(sheets).toHaveLength(1); expect(sheets[0].name).toBe('L3 SIL');
    const t = words.map((w) => w.text);
    expect(t).toContain('Semaine du 14-Dec-26 au 19-Dec-26'); expect(t).toContain('14/12/2026');
    expect(t.some((x) => x.startsWith('#'))).toBe(false);
  });
  it('donne à une cellule fusionnée la hauteur de toutes les lignes qu’elle couvre', () => {
    const big = words.find((w) => w.text === 'Intro Big-Data')!, small = words.find((w) => w.text === '8h00-8h30')!;
    expect(big.y1 - big.y0).toBeCloseTo(3 * (small.y1 - small.y0), 3);
  });
  it('alimente le lecteur de tableau : jours, semaine et créneau fusionné aux bonnes heures', () => {
    const r = parseTimetable(words, { exact: true });
    expect(r.monday).toEqual({ y: 2026, m: 12, d: 14 });
    const b = r.blocks.find((x) => x.subject === 'Intro Big-Data')!;
    expect([b.day, b.start, b.end]).toEqual([0, 8 * 60, 9 * 60 + 30]);
  });
  it('refuse un fichier qui n’est pas un classeur', () => {
    expect(() => readXlsx(new TextEncoder().encode('ceci n’est pas un zip').buffer as ArrayBuffer)).toThrow(/Excel/);
  });
});
