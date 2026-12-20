/** Présenter des images et des documents PDF (captures, cours, photos de tableau) pendant un appel : envoyés comme une vidéo nette, sans les déposer sur le serveur. */
const MAX_PIXELS = 1920 * 1440;   // une capture de téléphone (1080 × 2400) passe sans perte
const MAX_PAGES = 60;
/** Un point laser est dessiné dans l'image elle-même : il arrive donc chez tout le monde, sans autre échange. */
export interface Slides {
  stream: MediaStream; count: number; show: (index: number) => Promise<void>; stop: () => void;
  /** Rapport largeur / hauteur de la page affichée. */
  aspect: () => number;
  /** Place le pointeur laser (coordonnées de 0 à 1 dans la page) ; sans argument, le retire. */
  laser: (x?: number, y?: number) => void;
}

export const imageShareSupported = () => typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype && typeof createImageBitmap === 'function';
/** Seuls les navigateurs d'ordinateur savent partager l'écran : ni iPhone, ni iPad, ni Android ne le permettent (la fonction n'y existe pas, ou échoue toujours). */
export const shareSupported = () => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) return false;
  return !/Android|iPhone|iPad/i.test(navigator.userAgent);
};
export const pickScreen = () => navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: false });

/** Une page à montrer : rendue seulement quand on y arrive (un PDF de 60 pages ne se dessine pas d'un coup). */
type Page = () => Promise<ImageBitmap>;

async function pdfPages(file: File, room: number): Promise<Page[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = Math.min(doc.numPages, room);
  return Array.from({ length: n }, (_, i) => async () => {
    const page = await doc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(3, Math.sqrt(MAX_PIXELS / (base.width * base.height))) });
    const canvas = document.createElement('canvas'); canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    return createImageBitmap(canvas);
  });
}

/** Prépare les images et PDF choisis (60 pages au plus) ; échoue si le premier est illisible, rend null s'il n'y a rien à montrer. */
export async function openSlides(files: File[]): Promise<Slides | null> {
  const pages: Page[] = [];
  for (const f of files) {
    if (pages.length >= MAX_PAGES) break;
    if (f.type.startsWith('image/')) pages.push(() => createImageBitmap(f));
    else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) pages.push(...await pdfPages(f, MAX_PAGES - pages.length));
  }
  if (!pages.length) return null;
  const canvas = document.createElement('canvas');
  let bitmap: ImageBitmap | null = null, stopped = false, wanted = 0, dot: { x: number; y: number } | null = null;
  const paint = () => {
    const ctx = canvas.getContext('2d'); if (!bitmap || !ctx) return;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);   // image transparente : fond blanc lisible
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (dot) {   // point laser : rouge cerclé de blanc, lisible sur fond clair comme sombre
      const r = Math.max(14, canvas.width / 45), x = dot.x * canvas.width, y = dot.y * canvas.height;
      ctx.beginPath(); ctx.arc(x, y, r * 1.5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = 'rgba(230,30,30,0.95)'; ctx.fill();
    }
  };
  const show = async (index: number) => {
    const turn = ++wanted;
    const bmp = await pages[index]();
    if (stopped || turn !== wanted) { bmp.close(); return; }   // arrêté, ou une autre page demandée entre-temps
    bitmap?.close(); bitmap = bmp; dot = null;
    const k = Math.min(1, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
    const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
    canvas.width = even(bmp.width); canvas.height = even(bmp.height);
    paint();
  };
  await show(0);
  const stream = canvas.captureStream(10);
  const timer = window.setInterval(paint, 500);   // une image fixe doit être redessinée pour continuer d'être envoyée
  paint();
  const laser = (x?: number, y?: number) => { dot = x === undefined || y === undefined ? null : { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }; paint(); };
  return { stream, count: pages.length, show, laser, aspect: () => (canvas.height ? canvas.width / canvas.height : 1), stop: () => { stopped = true; window.clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); bitmap?.close(); bitmap = null; } };
}
