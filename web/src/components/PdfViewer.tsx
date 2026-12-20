import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Skeleton } from './ui';
import { imagesToPdf } from '../lib/imagesToPdf';

/* ── Annotations : coordonnées de 0 à 1 dans la page, donc valables à tous les zooms et à l'export ── */
type Pt = [number, number];
type Ann = ({ t: 'hl' | 'pen'; c: string; pts: Pt[] } | { t: 'txt'; c: string; x: number; y: number; s: string }) & { page: number };
type Tool = 'read' | 'hl' | 'pen' | 'txt';
const COLORS = ['#FFD60A', '#34C759', '#E5322D', '#1F5FD1'];
const DEFAULT_COLOR: Record<Tool, string> = { read: '#FFD60A', hl: '#FFD60A', pen: '#E5322D', txt: '#1F5FD1' };

function paint(ctx: CanvasRenderingContext2D, w: number, h: number, list: Ann[]) {
  ctx.clearRect(0, 0, w, h); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const a of list) {
    if (a.t === 'txt') {
      ctx.globalAlpha = 1; ctx.fillStyle = a.c; ctx.font = `600 ${Math.max(10, w * 0.024)}px sans-serif`; ctx.textBaseline = 'top';
      a.s.split('\n').forEach((l, i) => ctx.fillText(l, a.x * w, a.y * h + i * w * 0.03));
      continue;
    }
    if (!a.pts.length) continue;
    ctx.beginPath(); a.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
    if (a.pts.length === 1) ctx.lineTo(a.pts[0][0] * w + 0.1, a.pts[0][1] * h);
    ctx.strokeStyle = a.c; ctx.globalAlpha = a.t === 'hl' ? 0.35 : 1; ctx.lineWidth = a.t === 'hl' ? w * 0.024 : w * 0.006; ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/* ── Recherche : texte de chaque page, sans accents ni majuscules ── */
interface Hit { page: number; x: number; y: number; w: number; h: number }
const plain = (s: string) => { const n = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return n.length === s.length ? n : s.toLowerCase(); };

function PdfPage({ doc, n, zoom, hits, current, anns, tool, color, editing, onAdd, onEdit, onText }: {
  doc: any; n: number; zoom: number; hits: Hit[]; current: Hit | null; anns: Ann[]; tool: Tool; color: string;
  editing: { x: number; y: number } | null; onAdd: (a: Ann) => void; onEdit: (e: { page: number; x: number; y: number } | null) => void; onText: (page: number, x: number, y: number, s: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), ink = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const stroke = useRef<Pt[] | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setSeen(true); }, { rootMargin: '700px' });
    io.observe(el); return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let task: any, dead = false;
    (async () => {
      const page = await doc.getPage(n); if (dead) return;
      const base = page.getViewport({ scale: 1 }), dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp = page.getViewport({ scale: ((box.current?.clientWidth ?? 600) / base.width) * dpr });
      const c = canvas.current!; c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      task = page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp });
      await task.promise.catch(() => {});
    })();
    return () => { dead = true; task?.cancel?.(); };
  }, [seen, doc, n, zoom]);
  const redraw = useCallback((extra?: Pt[]) => {
    const c = ink.current, el = box.current; if (!c || !el) return;
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const live: Ann[] = extra && extra.length ? [{ page: n, t: tool === 'hl' ? 'hl' : 'pen', c: color, pts: extra }] : [];
    paint(c.getContext('2d')!, w, h, [...anns, ...live]);
  }, [anns, n, tool, color]);
  useEffect(() => { redraw(); }, [redraw, zoom, seen]);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => redraw()); ro.observe(el); return () => ro.disconnect(); }, [redraw]);

  const at = (e: { clientX: number; clientY: number; currentTarget: Element }): Pt => { const r = e.currentTarget.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  const draw = tool === 'hl' || tool === 'pen', active = tool !== 'read';
  return (
    <div ref={box} id={`pdf-page-${n}`} className="viewer-page" style={{ width: `${zoom * 100}%` }} aria-label={`Page ${n}`}>
      <canvas ref={canvas} />
      {hits.map((h, i) => <span key={i} className={`viewer-hit ${current === h ? 'is-current' : ''}`} style={{ left: `${h.x * 100}%`, top: `${h.y * 100}%`, width: `${h.w * 100}%`, height: `${h.h * 100}%` }} />)}
      <canvas ref={ink} className={`viewer-ink ${active ? 'is-active' : ''}`}
        onPointerDown={(e) => {
          if (!active) return;
          if (tool === 'txt') return;   // le texte s'ouvre au relâchement (onClick) : sinon le champ perd aussitôt le focus
          e.currentTarget.setPointerCapture(e.pointerId); stroke.current = [at(e)]; redraw(stroke.current);
        }}
        onClick={(e) => { if (tool === 'txt') { const [x, y] = at(e); onEdit({ page: n, x, y }); } }}
        onPointerMove={(e) => { if (draw && stroke.current) { stroke.current.push(at(e)); redraw(stroke.current); } }}
        onPointerUp={() => { if (draw && stroke.current) { onAdd({ page: n, t: tool === 'hl' ? 'hl' : 'pen', c: color, pts: stroke.current }); stroke.current = null; } }}
        onPointerCancel={() => { stroke.current = null; redraw(); }} />
      {editing && <input autoFocus className="viewer-note" aria-label="Texte à écrire sur la page" placeholder="Écrire…" style={{ left: `${editing.x * 100}%`, top: `${editing.y * 100}%`, color }}
        onKeyDown={(e) => { if (e.key === 'Enter') { onText(n, editing.x, editing.y, e.currentTarget.value); } else if (e.key === 'Escape') { e.stopPropagation(); onEdit(null); } }}
        onBlur={(e) => onText(n, editing.x, editing.y, e.currentTarget.value)} />}
    </div>
  );
}

export default function PdfViewer({ url, name, onSend }: { url: string; name: string; onSend?: (f: File) => void }) {
  const [buf, setBuf] = useState<ArrayBuffer | null>(null); const [err, setErr] = useState('');
  const [doc, setDoc] = useState<any>(null); const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dead = false;
    fetch(url, { credentials: 'same-origin' }).then(async (r) => { if (!r.ok) throw new Error(); const b = await r.arrayBuffer(); if (!dead) setBuf(b); }).catch(() => { if (!dead) setErr('Ce fichier n’a pas pu être chargé.'); });
    return () => { dead = true; };
  }, [url]);
  useEffect(() => {
    if (!buf) return;
    let dead = false, d: any;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        d = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
        if (!dead) setDoc(d);
      } catch { if (!dead) setErr('Ce PDF n’a pas pu être ouvert.'); }
    })();
    return () => { dead = true; d?.destroy?.(); };
  }, [buf]);

  // recherche
  const [q, setQ] = useState(''); const [hits, setHits] = useState<Hit[]>([]); const [cur, setCur] = useState(0); const [noText, setNoText] = useState(false);
  const texts = useRef(new Map<number, { items: any[]; w: number; h: number }>());
  useEffect(() => {
    if (!doc) return;
    const needle = plain(q.trim());
    if (needle.length < 2) { setHits([]); setNoText(false); return; }
    let dead = false;
    const t = window.setTimeout(async () => {
      const found: Hit[] = []; let anyText = false;
      for (let p = 1; p <= doc.numPages && found.length < 400; p++) {
        let pg = texts.current.get(p);
        if (!pg) { const page = await doc.getPage(p), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent(); pg = { items: tc.items.filter((i: any) => 'str' in i), w: vp.width, h: vp.height }; texts.current.set(p, pg); }
        if (dead) return;
        for (const it of pg.items) {
          if (!it.str.trim()) continue; anyText = true;
          const s = plain(it.str), hgt = it.height || Math.abs(it.transform[3]) || 10, len = it.str.length || 1, wid = it.width || len * hgt * 0.5;
          for (let at = s.indexOf(needle); at >= 0; at = s.indexOf(needle, at + needle.length)) {
            found.push({ page: p, x: (it.transform[4] + (wid * at) / len) / pg.w, y: (pg.h - it.transform[5] - hgt) / pg.h, w: (wid * needle.length) / len / pg.w, h: hgt / pg.h });
          }
        }
      }
      if (!dead) { setHits(found); setCur(0); setNoText(!anyText); }
    }, 250);
    return () => { dead = true; window.clearTimeout(t); };
  }, [q, doc]);
  const go = useCallback((i: number) => {
    if (!hits.length) return; const k = (i + hits.length) % hits.length; setCur(k);
    const h = hits[k], el = document.getElementById(`pdf-page-${h.page}`), sc = scroller.current;
    if (el && sc) sc.scrollTop = el.offsetTop + h.y * el.offsetHeight - sc.clientHeight / 3;
  }, [hits]);
  useEffect(() => { if (hits.length) go(0); }, [hits, go]);

  // annotations
  const [tool, setTool] = useState<Tool>('read'); const [color, setColor] = useState(DEFAULT_COLOR.read);
  const [anns, setAnns] = useState<Ann[]>([]); const [editing, setEditing] = useState<{ page: number; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const editRef = useRef(editing); editRef.current = editing;
  const pick = (t: Tool) => { setTool(t); setEditing(null); setColor(DEFAULT_COLOR[t]); };
  const byPage = useMemo(() => { const m = new Map<number, Ann[]>(); anns.forEach((a) => m.set(a.page, [...(m.get(a.page) ?? []), a])); return m; }, [anns]);
  const hitsByPage = useMemo(() => { const m = new Map<number, Hit[]>(); hits.forEach((h) => m.set(h.page, [...(m.get(h.page) ?? []), h])); return m; }, [hits]);

  /** Copie annotée : chaque page est redessinée avec les annotations, puis réunie en un PDF (les pages deviennent des images : le texte n'est plus sélectionnable). */
  async function exportCopy() {
    setBusy(true); setNote('');
    try {
      const pages = [];
      for (let p = 1; p <= Math.min(doc.numPages, 40); p++) {
        const page = await doc.getPage(p), base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: Math.min(3, 1800 / Math.max(base.width, base.height)) });
        const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        const ctx = c.getContext('2d')!; await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
        const layer = document.createElement('canvas'); layer.width = c.width; layer.height = c.height;
        paint(layer.getContext('2d')!, c.width, c.height, byPage.get(p) ?? []); ctx.drawImage(layer, 0, 0);
        const blob: Blob | null = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85)); if (!blob) throw new Error();
        pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height });
      }
      const file = new File([imagesToPdf(pages) as BlobPart], `${name.replace(/\.pdf$/i, '')} (annoté).pdf`, { type: 'application/pdf' });
      if (onSend) { onSend(file); setNote('Copie annotée ajoutée aux fichiers à envoyer.'); }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); setNote('Copie annotée téléchargée.'); }
      if (doc.numPages > 40) setNote((n) => `${n} Seules les 40 premières pages sont incluses.`);
    } catch { setNote('La copie annotée n’a pas pu être créée.'); }
    setBusy(false);
  }

  if (err || !doc) return err ? <p className="muted viewer-msg" role="alert">{err}</p> : <div className="viewer-msg"><Skeleton h={120} /></div>;
  const tools: [Tool, string][] = [['read', 'Lire'], ['hl', 'Surligner'], ['pen', 'Stylo'], ['txt', 'Texte']];
  return (
    <div className="viewer-pdf">
      <div className="viewer-tools" role="toolbar" aria-label="Recherche et annotations">
        <input type="search" className="input viewer-q" placeholder="Rechercher dans le document" aria-label="Rechercher dans le document" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(cur + (e.shiftKey ? -1 : 1)); } }} />
        {q.trim().length >= 2 && <>
          <span className="small muted" role="status" aria-live="polite">{noText ? 'Aucun texte à chercher (document scanné ?)' : hits.length ? `${cur + 1} sur ${hits.length}` : 'Aucun résultat'}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => go(cur - 1)} disabled={!hits.length} aria-label="Résultat précédent">↑</button>
          <button className="btn btn-ghost btn-sm" onClick={() => go(cur + 1)} disabled={!hits.length} aria-label="Résultat suivant">↓</button>
        </>}
        <span className="grow" />
        <span className="small muted">{doc.numPages} page{doc.numPages > 1 ? 's' : ''}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.25).toFixed(2)))} aria-label="Réduire">−</button>
        <span className="small" aria-live="polite">{Math.round(zoom * 100)} %</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} aria-label="Agrandir">+</button>
      </div>
      <div className="viewer-tools" role="toolbar" aria-label="Annoter">
        {tools.map(([t, l]) => <button key={t} className={`btn btn-sm ${tool === t ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={tool === t} onClick={() => pick(t)}>{l}</button>)}
        {tool !== 'read' && COLORS.map((c) => <button key={c} className={`viewer-color ${color === c ? 'is-on' : ''}`} style={{ background: c }} aria-label={`Couleur ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} />)}
        <button className="btn btn-ghost btn-sm" onClick={() => setAnns((a) => a.slice(0, -1))} disabled={!anns.length} aria-label="Annuler la dernière annotation">↶ Annuler</button>
        {anns.length > 0 && <button className="btn btn-secondary btn-sm" onClick={() => void exportCopy()} disabled={busy}>{busy ? 'Création…' : onSend ? 'Joindre la copie annotée' : 'Copie annotée'}</button>}
      </div>
      {note && <p className="small muted" role="status">{note}</p>}
      <div className="viewer-scroll" ref={scroller}>
        {Array.from({ length: doc.numPages }, (_, i) => {
          const p = i + 1, ph = hitsByPage.get(p) ?? [];
          return <PdfPage key={p} doc={doc} n={p} zoom={zoom} hits={ph} current={hits[cur] ?? null} anns={byPage.get(p) ?? []} tool={tool} color={color}
            editing={editing && editing.page === p ? editing : null} onAdd={(a) => setAnns((c) => [...c, a])} onEdit={setEditing}
            onText={(pg, x, y, s) => { if (!editRef.current) return; editRef.current = null; setEditing(null); if (s.trim()) setAnns((c) => [...c, { page: pg, t: 'txt', c: color, x, y, s: s.trim() }]); }} />;
        })}
      </div>
    </div>
  );
}
