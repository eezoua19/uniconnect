/** Montrer des images (captures, photos de cours) pendant un appel : envoyées comme une vidéo nette, sans les déposer sur le serveur. */
const MAX_PIXELS = 1920 * 1440;   // une capture de téléphone (1080 × 2400) passe sans perte
export interface Slides { stream: MediaStream; count: number; show: (index: number) => Promise<void>; stop: () => void }

export const imageShareSupported = () => typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype && typeof createImageBitmap === 'function';
/** Ordinateurs et iPhone/iPad récents. Aucun navigateur Android ne sait partager l'écran : on y propose de montrer des images. */
export const shareSupported = () => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) return false;
  return !/Android/i.test(navigator.userAgent);   // d'anciennes versions exposent la fonction mais elle échoue toujours
};
export const pickScreen = () => navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: false });

/** Prépare les images choisies (30 au plus) ; échoue si la première est illisible, rend null s'il n'y a aucune image. */
export async function openSlides(files: File[]): Promise<Slides | null> {
  const images = files.filter((f) => f.type.startsWith('image/')).slice(0, 30);
  if (!images.length) return null;
  const canvas = document.createElement('canvas');
  let bitmap: ImageBitmap | null = null, stopped = false, wanted = 0;
  const paint = () => {
    const ctx = canvas.getContext('2d'); if (!bitmap || !ctx) return;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);   // image transparente : fond blanc lisible
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  };
  const show = async (index: number) => {
    const turn = ++wanted;
    const bmp = await createImageBitmap(images[index]);
    if (stopped || turn !== wanted) { bmp.close(); return; }   // arrêté, ou une autre image demandée entre-temps
    bitmap?.close(); bitmap = bmp;
    const k = Math.min(1, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
    const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
    canvas.width = even(bmp.width); canvas.height = even(bmp.height);
    paint();
  };
  await show(0);
  const stream = canvas.captureStream(5);
  const timer = window.setInterval(paint, 500);   // une image fixe doit être redessinée pour continuer d'être envoyée
  paint();
  return { stream, count: images.length, show, stop: () => { stopped = true; window.clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); bitmap?.close(); bitmap = null; } };
}
