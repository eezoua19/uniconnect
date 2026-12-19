/**
 * Lecture d'un fichier d'emploi du temps déposé par le secrétariat : PDF, image (photo, capture) ou classeur Excel.
 * Tout se fait dans le navigateur de la secrétaire : le fichier n'est envoyé à aucun service externe.
 * Les bibliothèques (lecture de PDF, d'images, d'Excel) ne sont chargées qu'au moment où on en a besoin.
 */
import type { Word } from './gridParser';
import { readXlsx } from './readXlsx';

export type Page = { words: Word[]; exact: boolean; label: string };
export type Extracted = { method: 'pdf' | 'pdf-scan' | 'image' | 'excel'; pages: Page[] };
export type Progress = (message: string, ratio?: number) => void;

const MAX_BYTES = 15 * 1024 * 1024;
const IMAGE = /\.(png|jpe?g|webp|bmp|gif)$/i;

export function kindOfFile(f: File): 'pdf' | 'image' | 'excel' | 'csv' | 'old-excel' | null {
  if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') return 'pdf';
  if (IMAGE.test(f.name) || f.type.startsWith('image/')) return 'image';
  if (/\.xlsx$/i.test(f.name)) return 'excel';
  if (/\.xls$/i.test(f.name)) return 'old-excel';
  if (/\.csv$/i.test(f.name)) return 'csv';
  return null;
}

/** Coupe une chaîne en mots et répartit leur position le long de la boîte d'origine. */
export function splitWords(text: string, x0: number, x1: number, y0: number, y1: number): Word[] {
  const parts = [...text.matchAll(/\S+/g)];
  if (parts.length <= 1) return text.trim() ? [{ text: text.trim(), x0, x1, y0, y1 }] : [];
  const total = Math.max(text.length, 1), w = x1 - x0;
  return parts.map((m) => ({ text: m[0], x0: x0 + (m.index! / total) * w, x1: x0 + ((m.index! + m[0].length) / total) * w, y0, y1 }));
}

export async function extractFile(file: File, onProgress: Progress): Promise<Extracted> {
  const kind = kindOfFile(file);
  if (!kind) throw new Error('Format non pris en charge. Déposez un PDF, une image (PNG, JPG) ou un fichier Excel (.xlsx).');
  if (kind === 'csv') throw new Error('Pour un fichier CSV, utilisez le bouton « Importer (CSV) ».');
  if (kind === 'old-excel') throw new Error('Ce fichier Excel est au format ancien (.xls). Ouvrez-le dans Excel puis « Enregistrer sous » au format .xlsx, ou exportez-le en PDF.');
  if (file.size > MAX_BYTES) throw new Error('Fichier trop volumineux (15 Mo maximum).');
  if (kind === 'excel') return readExcel(file, onProgress);
  if (kind === 'image') return { method: 'image', pages: [{ words: await ocr(await loadImage(file), onProgress), exact: false, label: file.name }] };
  return readPdf(file, onProgress);
}

// ── PDF : couche de texte, sinon lecture de l'image de la page ──
async function readPdf(file: File, onProgress: Progress): Promise<Extracted> {
  onProgress('Ouverture du PDF…');
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: Page[] = [];
  let scanned = false;
  const n = Math.min(doc.numPages, 12);
  for (let p = 1; p <= n; p++) {
    onProgress(`Lecture de la page ${p} sur ${n}…`, (p - 1) / n);
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    let words: Word[] = [];
    for (const it of tc.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const x = it.transform[4], base = it.transform[5], h = it.height || Math.abs(it.transform[3]) || 10;
      words.push(...splitWords(it.str, x, x + (it.width || it.str.length * h * 0.5), vp.height - base - h, vp.height - base));
    }
    if (words.length < 8) {   // PDF scanné : aucune couche de texte → lecture de l'image de la page
      scanned = true;
      const scale = 2.5, big = page.getViewport({ scale });
      const canvas = document.createElement('canvas'); canvas.width = Math.floor(big.width); canvas.height = Math.floor(big.height);
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: big }).promise;
      words = (await ocr(canvas, onProgress, 1)).map((w) => ({ ...w, x0: w.x0 / scale, x1: w.x1 / scale, y0: w.y0 / scale, y1: w.y1 / scale }));
    }
    pages.push({ words, exact: false, label: `Page ${p}` });
  }
  await task.destroy();
  return { method: scanned ? 'pdf-scan' : 'pdf', pages };
}

// ── Image : lecture du texte (français), hébergée sur le site lui-même ──
async function loadImage(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(3, Math.max(1, 2600 / bmp.width));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  // niveaux de gris + étirement du contraste : les cellules colorées restent lisibles
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0; d[i] = y; lo = Math.min(lo, y); hi = Math.max(hi, y); }
  const k = hi > lo ? 255 / (hi - lo) : 1;
  for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * k)); d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(img, 0, 0);
  (c as any).__scale = scale;
  return c;
}

async function ocr(canvas: HTMLCanvasElement, onProgress: Progress, scale = (canvas as any).__scale ?? 1): Promise<Word[]> {
  onProgress('Préparation de la lecture du texte…');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('fra', 1, {
    workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr/lang', workerBlobURL: false, gzip: true,
    logger: (m: any) => { if (m.status === 'recognizing text') onProgress('Lecture du texte de l’image…', m.progress); },
  });
  try {
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    const words: Word[] = [];
    for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) {
      if (w.confidence >= 30 && w.text.trim()) words.push({ text: w.text.trim(), x0: w.bbox.x0 / scale, x1: w.bbox.x1 / scale, y0: w.bbox.y0 / scale, y1: w.bbox.y1 / scale });
    }
    return words;
  } finally { await worker.terminate(); }
}

// ── Excel : les cellules (fusionnées ou non) donnent des positions exactes ──
async function readExcel(file: File, onProgress: Progress): Promise<Extracted> {
  onProgress('Ouverture du classeur Excel…');
  const sheets = readXlsx(await file.arrayBuffer());
  if (!sheets.length) throw new Error('Le classeur ne contient aucune cellule remplie.');
  return { method: 'excel', pages: sheets.map((s) => ({ words: s.words, exact: true, label: s.name })) };
}
