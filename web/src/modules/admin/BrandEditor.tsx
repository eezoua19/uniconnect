import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Button, errMsg, useToast } from '../../components/ui';
import { useBrand } from '../../components/Brand';
import { useSensitive } from './Admin';

const MAX = { any512: 250_000, any192: 80_000, maskable512: 250_000 };

/** Dessine le logo choisi dans un carré (sans déformation) ; `scale` < 1 laisse une marge (zone de sécurité des icônes « maskable »). */
function render(img: HTMLImageElement, size: number, scale: number, bg: string | null): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, size, size); }
  const k = Math.min(size / img.naturalWidth, size / img.naturalHeight) * scale;
  const w = img.naturalWidth * k, h = img.naturalHeight * k;
  g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  return c;
}
const toB64 = (c: HTMLCanvasElement) => new Promise<string>((res, rej) => c.toBlob((b) => {
  if (!b) return rej(new Error('Conversion impossible'));
  const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(r.error); r.readAsDataURL(b);
}, 'image/png'));

/** Super Administrateur : remplacer le logo. Trois PNG sont fabriqués ici (512, 192 et une version « maskable » sur fond uni) puis vérifiés par le serveur. */
export function BrandEditor() {
  const toast = useToast(); const qc = useQueryClient(); const { data: brand } = useBrand();
  const { run, modal } = useSensitive();
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [bg, setBg] = useState('#14847A');
  const [busy, setBusy] = useState(false);
  const p1 = useRef<HTMLCanvasElement>(null); const p2 = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!img) return;
    for (const [ref, c] of [[p1, render(img, 96, 1, null)], [p2, render(img, 96, 0.62, bg)]] as const) {
      const cv = ref.current; const ctx = cv?.getContext('2d');
      if (cv && ctx) { cv.width = cv.height = 96; ctx.drawImage(c, 0, 0); }
    }
  }, [img, bg]);

  function pick(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { toast('Choisissez une image PNG, JPEG ou WebP (le SVG n’est pas accepté).', 'error'); return; }
    if (f.size > 8_000_000) { toast('Image trop volumineuse (8 Mo maximum).', 'error'); return; }
    const url = URL.createObjectURL(f); const i = new Image();
    i.onload = () => { URL.revokeObjectURL(url); if (Math.min(i.naturalWidth, i.naturalHeight) < 192) toast('Image petite (moins de 192 px) : le rendu sera flou. Préférez au moins 512 × 512.', 'error'); setImg(i); };
    i.onerror = () => { URL.revokeObjectURL(url); toast('Cette image n’a pas pu être lue.', 'error'); };
    i.src = url;
  }

  async function save() {
    if (!img) return;
    setBusy(true);
    try {
      const body = { any512: await toB64(render(img, 512, 1, null)), any192: await toB64(render(img, 192, 1, null)), maskable512: await toB64(render(img, 512, 0.62, bg)) };
      for (const k of Object.keys(MAX) as (keyof typeof MAX)[]) if (body[k].length * 0.75 > MAX[k]) throw new Error('Cette image donne un fichier trop lourd : utilisez un logo plus simple (moins de couleurs, formes nettes).');
      await run(() => api.put('/brand/logo', body), () => { toast('Logo mis à jour partout', 'success'); setImg(null); void qc.invalidateQueries({ queryKey: ['brand'] }); });
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  async function reset() {
    setBusy(true);
    try { await run(() => api.del('/brand/logo'), () => { toast('Logo d’origine rétabli', 'success'); void qc.invalidateQueries({ queryKey: ['brand'] }); }); }
    catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }

  return (
    <div className="card stack" style={{ maxWidth: 720 }}>
      <h3>Identité visuelle</h3>
      <p className="small muted">Le logo choisi remplace celui d’origine <strong>partout</strong> : barre latérale, connexion, carte étudiante, onglet du navigateur, icône d’installation de l’application sur téléphone et notifications. Les personnes déjà connectées le voient en rechargeant la page (ou en quelques instants).</p>
      <div className="row wrap" style={{ alignItems: 'center' }}>
        <span className="small">Logo actuel :</span>
        {brand?.custom ? <img src={`/icons/icon-192.png?v=${brand.version}`} alt="Logo actuel" width={48} height={48} style={{ borderRadius: 12 }} /> : <span className="brand-mark" aria-label="Logo d’origine" role="img" />}
        <span className="small faint">{brand?.custom ? 'personnalisé' : 'logo d’origine'}</span>
      </div>
      <label className="field"><span className="label">Nouveau logo (PNG, JPEG ou WebP, carré de préférence, 512 × 512 px ou plus)</span>
        <input className="input" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Fichier du nouveau logo" onChange={(e) => pick(e.target.files?.[0])} /></label>
      {img && (
        <div className="stack">
          <div className="row wrap" style={{ alignItems: 'flex-end', ['--gap' as any]: '20px' }}>
            <figure style={{ margin: 0 }}><canvas ref={p1} aria-label="Aperçu de l’icône" role="img" style={{ width: 96, height: 96, borderRadius: 20, background: 'repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 50% / 16px 16px' }} /><figcaption className="small faint">Icône (fond transparent)</figcaption></figure>
            <figure style={{ margin: 0 }}><canvas ref={p2} aria-label="Aperçu de l’icône d’installation" role="img" style={{ width: 96, height: 96, borderRadius: 48 }} /><figcaption className="small faint">Icône d’installation (fond uni)</figcaption></figure>
            <label className="field"><span className="label">Couleur du fond de l’icône d’installation</span><input type="color" value={bg} onChange={(e) => setBg(e.target.value)} aria-label="Couleur du fond" /></label>
          </div>
          <div className="row"><Button variant="primary" loading={busy} onClick={save}>Appliquer ce logo partout</Button><Button variant="ghost" onClick={() => setImg(null)}>Annuler</Button></div>
        </div>)}
      {brand?.custom && !img && <div><Button loading={busy} onClick={reset}>Revenir au logo d’origine</Button></div>}
      <p className="small faint">Opération sensible : votre mot de passe vous est redemandé, et le changement est inscrit dans le journal d’audit.</p>
      {modal}
    </div>
  );
}
