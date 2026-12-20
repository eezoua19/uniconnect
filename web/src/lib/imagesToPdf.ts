/** Une page de PDF : une image JPEG. */
export interface PdfImage { jpeg: Uint8Array; width: number; height: number }

/**
 * Assemble des images JPEG en un PDF (une image par page, largeur A4). Aucune bibliothèque : un PDF est un fichier de texte et de blocs d'octets
 * numérotés, avec une table (xref) qui donne la position de chaque bloc.
 */
export function imagesToPdf(images: PdfImage[]): Uint8Array {
  const enc = new TextEncoder(), chunks: Uint8Array[] = [], offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); len += u.length; };
  const obj = (id: number, body: () => void) => { offsets[id] = len; push(`${id} 0 obj\n`); body(); push('endobj\n'); };
  const n = images.length;
  push('%PDF-1.4\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>\n'));
  obj(2, () => push(`<< /Type /Pages /Kids [${images.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] /Count ${n} >>\n`));
  images.forEach((im, i) => {
    const w = 595, h = Math.max(1, Math.round((595 * im.height) / im.width)), page = 3 + 3 * i, content = page + 1, image = page + 2;
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(page, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${content} 0 R /Resources << /XObject << /Im0 ${image} 0 R >> >> >>\n`));
    obj(content, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\n`));
    obj(image, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`); push(im.jpeg); push('\nendstream\n'); });
  });
  const total = 3 + 3 * n, xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n${Array.from({ length: total - 1 }, (_, k) => `${String(offsets[k + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Photo de document → JPEG réduit (1600 px au plus), en noir et blanc contrasté si demandé : un papier lu à la lumière d'une salle devient net. */
export async function scanPage(file: File, blackWhite: boolean): Promise<PdfImage> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h); bmp.close?.();
  if (blackWhite) {
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    let lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10; d[i] = g; if (g < lo) lo = g; if (g > hi) hi = g; }
    const span = Math.max(40, hi - lo);   // étire le contraste : le papier devient blanc, l'encre noire
    for (let i = 0; i < d.length; i += 4) { const v = Math.min(255, Math.max(0, ((d[i] - lo) / span) * 280)); d[i] = d[i + 1] = d[i + 2] = v; }
    ctx.putImageData(img, 0, 0);
  }
  const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Image illisible');
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}
