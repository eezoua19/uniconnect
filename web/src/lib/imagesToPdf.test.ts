import { describe, expect, test } from 'vitest';
import { imagesToPdf } from './imagesToPdf';

const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('imagesToPdf', () => {
  const jpeg = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 256);
  test('un PDF valide : en-tête, une page par image, table des positions exacte', () => {
    const pdf = imagesToPdf([{ jpeg: jpeg(300), width: 800, height: 1200 }, { jpeg: jpeg(120), width: 1000, height: 500 }]);
    const t = text(pdf);
    expect(t.startsWith('%PDF-1.4')).toBe(true); expect(t.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(t).toContain('/Count 2'); expect(t).toContain('/MediaBox [0 0 595 893]'); expect(t).toContain('/MediaBox [0 0 595 298]');
    // chaque entrée de la table pointe exactement sur « N 0 obj »
    const start = Number(/startxref\n(\d+)/.exec(t)![1]);
    const rows = [...t.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(rows).toHaveLength(8);
    rows.forEach((o, i) => expect(t.slice(o, o + 10)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
  });
  test('les octets de l’image sont recopiés tels quels', () => {
    const j = jpeg(64); const pdf = imagesToPdf([{ jpeg: j, width: 10, height: 10 }]);
    const t = text(pdf); const at = t.indexOf('stream\n', t.indexOf('/Subtype /Image')) + 7;
    expect([...pdf.slice(at, at + 64)]).toEqual([...j]);
  });
});
