import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fileUrl, fmtSize } from '../lib/api';
import { Modal, Skeleton } from './ui';
import { I } from './icons';
import { closeFile, useViewedFile, type ViewedFile } from './fileStore';

type Kind = 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'csv' | 'docx' | 'xlsx' | 'pptx' | 'none';
const extOf = (n: string) => n.split('.').pop()?.toLowerCase() ?? '';
export function kindOf(f: Pick<ViewedFile, 'name' | 'mime'>): Kind {
  const ext = extOf(f.name), m = f.mime ?? '';
  if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (m.startsWith('audio/') || ['mp3', 'm4a', 'ogg', 'wav'].includes(ext)) return 'audio';
  if (m.startsWith('video/') || ext === 'mp4') return 'video';
  if (ext === 'csv') return 'csv';
  if (m.startsWith('text/') || ['txt', 'md'].includes(ext)) return 'text';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'pptx') return 'pptx';
  return 'none';
}

const MAX_ENTRY = 25 * 1024 * 1024;   // protection contre les archives piégées
const MAX_TEXT = 300_000;

/** Données du fichier, ou le message d'erreur à montrer. */
function useBytes(url: string) {
  const [s, set] = useState<{ buf?: ArrayBuffer; err?: string }>({});
  useEffect(() => {
    let dead = false;
    fetch(url, { credentials: 'same-origin' }).then(async (r) => { if (!r.ok) throw new Error(); const buf = await r.arrayBuffer(); if (!dead) set({ buf }); }).catch(() => { if (!dead) set({ err: 'Ce fichier n’a pas pu être chargé.' }); });
    return () => { dead = true; };
  }, [url]);
  return s;
}

function Loading({ err }: { err?: string }) { return err ? <p className="muted viewer-msg" role="alert">{err}</p> : <div className="viewer-msg"><Skeleton h={120} /></div>; }

// ── PDF : pages dessinées au fur et à mesure qu'on les fait défiler ──
function PdfPage({ doc, n, zoom }: { doc: any; n: number; zoom: number }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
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
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp = page.getViewport({ scale: ((box.current?.clientWidth ?? 600) / base.width) * dpr });
      const c = canvas.current!; c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      task = page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp });
      await task.promise.catch(() => {});
    })();
    return () => { dead = true; task?.cancel?.(); };
  }, [seen, doc, n, zoom]);
  return <div ref={box} className="viewer-page" style={{ width: `${zoom * 100}%` }} aria-label={`Page ${n}`}><canvas ref={canvas} /></div>;
}
function PdfView({ url }: { url: string }) {
  const { buf, err } = useBytes(url);
  const [doc, setDoc] = useState<any>(null); const [bad, setBad] = useState(''); const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!buf) return;
    let dead = false, d: any;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        d = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
        if (!dead) setDoc(d);
      } catch { if (!dead) setBad('Ce PDF n’a pas pu être ouvert.'); }
    })();
    return () => { dead = true; d?.destroy?.(); };
  }, [buf]);
  if (err || bad || !doc) return <Loading err={err || bad} />;
  return (
    <div className="viewer-pdf">
      <div className="viewer-tools" role="toolbar" aria-label="Zoom">
        <span className="muted small">{doc.numPages} page{doc.numPages > 1 ? 's' : ''}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.25).toFixed(2)))} aria-label="Réduire">−</button>
        <span className="small" aria-live="polite">{Math.round(zoom * 100)} %</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} aria-label="Agrandir">+</button>
      </div>
      <div className="viewer-scroll">{Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} zoom={zoom} />)}</div>
    </div>
  );
}

// ── Texte et tableaux CSV ──
function csvRows(src: string): string[][] {
  const delim = (src.split('\n', 1)[0].match(/;/g)?.length ?? 0) > (src.split('\n', 1)[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < src.length && rows.length < 500; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
function Grid({ rows }: { rows: string[][] }) {
  return <div className="viewer-scroll"><table className="viewer-table"><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => (i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>))}</tr>)}</tbody></table></div>;
}
function TextView({ url, csv }: { url: string; csv: boolean }) {
  const { buf, err } = useBytes(url);
  if (!buf) return <Loading err={err} />;
  const full = new TextDecoder().decode(buf), t = full.slice(0, MAX_TEXT);
  return <>{csv ? <Grid rows={csvRows(t)} /> : <pre className="viewer-text">{t}</pre>}{full.length > MAX_TEXT && <p className="muted small viewer-msg">Aperçu limité au début du fichier. Téléchargez-le pour tout lire.</p>}</>;
}

// ── Word, Excel, PowerPoint : lecture du contenu (le fichier est une archive ZIP de fichiers XML), sans la mise en page d'origine ──
const parse = (b: Uint8Array | undefined) => (b ? new DOMParser().parseFromString(new TextDecoder().decode(b), 'application/xml') : null);
const tags = (n: ParentNode | null, tag: string) => (n ? Array.from((n as Element).getElementsByTagName(tag)) : []);
const runText = (p: Element) => { let s = ''; p.querySelectorAll('*').forEach((e) => { const t = e.tagName; if (t === 'w:t' || t === 'a:t') s += e.textContent ?? ''; else if (t === 'w:tab') s += '\t'; else if (t === 'w:br') s += '\n'; }); return s; };

async function unzipOffice(buf: ArrayBuffer, want: RegExp) {
  const { unzipSync } = await import('fflate');
  return unzipSync(new Uint8Array(buf), { filter: (f) => { if (f.originalSize > MAX_ENTRY) throw new Error('trop volumineux'); return want.test(f.name); } });
}

type Block = { kind: 'p'; text: string; head: boolean } | { kind: 'table'; rows: string[][] };
function docxBlocks(files: Record<string, Uint8Array>): Block[] {
  const body = parse(files['word/document.xml'])?.getElementsByTagName('w:body')[0];
  if (!body) throw new Error('vide');
  const out: Block[] = [];
  for (const el of Array.from(body.children)) {
    if (el.tagName === 'w:p') { const text = runText(el); const st = el.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') ?? ''; if (text.trim() || out.length) out.push({ kind: 'p', text, head: /^(Heading|Titre|Title)/i.test(st) }); }
    else if (el.tagName === 'w:tbl') out.push({ kind: 'table', rows: tags(el, 'w:tr').map((tr) => tags(tr, 'w:tc').map((tc) => tags(tc, 'w:p').map(runText).join('\n'))) });
  }
  return out;
}
function DocxView({ url }: { url: string }) {
  const { buf, err } = useBytes(url);
  const [blocks, setBlocks] = useState<Block[] | null>(null); const [bad, setBad] = useState('');
  useEffect(() => { if (buf) unzipOffice(buf, /^word\/document\.xml$/).then((f) => setBlocks(docxBlocks(f)), () => setBad('Ce document Word n’a pas pu être lu.')); }, [buf]);
  if (!blocks) return <Loading err={err || bad} />;
  return <div className="viewer-doc">{blocks.slice(0, 3000).map((b, i) => b.kind === 'table' ? <Grid key={i} rows={b.rows} /> : b.head ? <h3 key={i}>{b.text}</h3> : <p key={i}>{b.text || '\u00a0'}</p>)}<p className="muted small">Aperçu du texte : la mise en page d’origine n’est pas reproduite.</p></div>;
}

const colIndex = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
type Sheet = { name: string; rows: string[][] };
function xlsxSheets(files: Record<string, Uint8Array>): Sheet[] {
  const wb = parse(files['xl/workbook.xml']); if (!wb) throw new Error('vide');
  const rels = new Map(tags(parse(files['xl/_rels/workbook.xml.rels']), 'Relationship').map((r) => [r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '']));
  const shared = tags(parse(files['xl/sharedStrings.xml']), 'si').map((si) => tags(si, 't').map((t) => t.textContent ?? '').join(''));
  return tags(wb, 'sheet').slice(0, 12).map((s) => {
    const target = rels.get(s.getAttribute('r:id') ?? '') ?? ''; const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const rows: string[][] = [];
    for (const r of tags(parse(files[path]), 'row').slice(0, 300)) {
      const row: string[] = [];
      for (const c of tags(r, 'c')) {
        const col = colIndex(c.getAttribute('r') ?? 'A1'); if (col > 40) continue;
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        row[col] = c.getAttribute('t') === 's' ? shared[Number(v)] ?? '' : c.getAttribute('t') === 'inlineStr' ? tags(c, 't').map((t) => t.textContent ?? '').join('') : v;
      }
      rows.push(Array.from(row, (x) => x ?? ''));
    }
    return { name: s.getAttribute('name') ?? 'Feuille', rows };
  });
}
function XlsxView({ url }: { url: string }) {
  const { buf, err } = useBytes(url);
  const [sheets, setSheets] = useState<Sheet[] | null>(null); const [bad, setBad] = useState(''); const [at, setAt] = useState(0);
  useEffect(() => { if (buf) unzipOffice(buf, /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/).then((f) => setSheets(xlsxSheets(f)), () => setBad('Ce classeur Excel n’a pas pu être lu.')); }, [buf]);
  if (!sheets) return <Loading err={err || bad} />;
  return <div className="viewer-xlsx">
    {sheets.length > 1 && <div className="tabs" role="tablist">{sheets.map((s, i) => <button key={i} role="tab" aria-selected={at === i} className="tab" onClick={() => setAt(i)}>{s.name}</button>)}</div>}
    <Grid rows={sheets[at]?.rows ?? []} />
    <p className="muted small viewer-msg">Valeurs enregistrées (les formules ne sont pas recalculées), 300 lignes au plus.</p>
  </div>;
}

function PptxView({ url }: { url: string }) {
  const { buf, err } = useBytes(url);
  const [slides, setSlides] = useState<string[][] | null>(null); const [bad, setBad] = useState('');
  useEffect(() => {
    if (!buf) return;
    unzipOffice(buf, /^ppt\/slides\/slide\d+\.xml$/).then((f) => setSlides(Object.keys(f).sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, ''))).slice(0, 100).map((k) => tags(parse(f[k]), 'a:p').map(runText).filter((t) => t.trim()))), () => setBad('Cette présentation n’a pas pu être lue.'));
  }, [buf]);
  if (!slides) return <Loading err={err || bad} />;
  return <div className="viewer-doc">{slides.map((paras, i) => <section key={i} className="viewer-slide"><small className="muted">Diapositive {i + 1}</small>{paras.map((p, j) => (j === 0 ? <h3 key={j}>{p}</h3> : <p key={j}>{p}</p>))}</section>)}<p className="muted small">Aperçu du texte des diapositives : images et mise en page ne sont pas reproduites.</p></div>;
}

function Body({ file }: { file: ViewedFile }) {
  const kind = kindOf(file), view = fileUrl(file.id, true);
  const [zoomed, setZoomed] = useState(false);
  switch (kind) {
    case 'image': return <div className={`viewer-img-wrap ${zoomed ? 'is-zoom' : ''}`}><button type="button" className="viewer-img-btn" onClick={() => setZoomed(!zoomed)} aria-label={zoomed ? 'Réduire l’image' : 'Agrandir l’image'}><img src={view} alt={file.name} /></button></div>;
    case 'pdf': return <PdfView url={view} />;
    case 'audio': return <div className="viewer-msg"><audio src={view} controls autoPlay style={{ width: '100%' }} /></div>;
    case 'video': return <video className="viewer-video" src={view} controls playsInline />;
    case 'text': case 'csv': return <TextView url={view} csv={kind === 'csv'} />;
    case 'docx': return <DocxView url={view} />;
    case 'xlsx': return <XlsxView url={view} />;
    case 'pptx': return <PptxView url={view} />;
    default: return <p className="muted viewer-msg">Ce type de fichier ({extOf(file.name) ? `.${extOf(file.name)}` : 'inconnu'}) ne peut pas s’afficher dans l’application. Téléchargez-le pour l’ouvrir avec une autre application.</p>;
  }
}

/** Visionneuse : ouvre le fichier dans l'application, sans le télécharger. Affichée une seule fois, dans la coque. */
export default function FileLayer() {
  const f = useViewedFile();
  if (!f) return null;
  return createPortal(
    <Modal title={f.name} wide onClose={closeFile} footer={<a className="btn btn-secondary" href={fileUrl(f.id)}><I.download size={16} /> Télécharger{f.size ? ` (${fmtSize(f.size)})` : ''}</a>}>
      <div className="viewer"><Body key={f.id} file={f} /></div>
    </Modal>, document.body);
}
