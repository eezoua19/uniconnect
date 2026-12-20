/**
 * Réduit une image avant l'envoi : une photo de téléphone pèse 3 à 8 Mo, alors qu'une photo de profil
 * s'affiche à 36–56 px (ou ~400 px en grand). On l'envoie donc à 512 px de côté au plus.
 * Si le navigateur ne sait pas la décoder (ou si le résultat n'est pas plus léger), on garde l'original.
 */
export async function shrinkImage(file: File, maxSide = 512): Promise<File> {
  try {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file;
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const ratio = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * ratio)); const h = Math.max(1, Math.round(bmp.height * ratio));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) { bmp.close?.(); return file; }
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);   // PNG transparent : fond blanc, comme en JPEG
    ctx.drawImage(bmp, 0, 0, w, h); bmp.close?.();
    const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return file; }
}
