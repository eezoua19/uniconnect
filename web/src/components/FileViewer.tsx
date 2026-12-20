import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fileUrl, fmtSize } from '../lib/api';
import { Modal, Skeleton } from './ui';
import { I } from './icons';
import { closeFile, useViewedFile, type ViewedFile } from './fileStore';

const PdfViewer = lazy(() => import('./PdfViewer'));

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

// ── Recherche dans le texte affiché (Word, Excel, PowerPoint, texte, CSV) : surlignage natif du navigateur, sans toucher au contenu ──
const hasHighlights = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof (globalThis as any).Highlight === 'function';
const flat = (s: string) => { const n = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return n.length === s.length ? n : s.toLowerCase(); };
function Searchable({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState(''); const [ranges, setRanges] = useState<Range[]>([]); const [cur, setCur] = useState(0);
  const ok = hasHighlights();
  useEffect(() => {
    if (!ok) return;
    const el = root.current; const needle = flat(q.trim());
    if (!el || needle.length < 2) { setRanges([]); return; }
    const found: Range[] = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = w.nextNode(); node && found.length < 500; node = w.nextNode()) {
      const t = flat(node.textContent ?? '');
      for (let at = t.indexOf(needle); at >= 0; at = t.indexOf(needle, at + needle.length)) { const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + needle.length); found.push(r); }
    }
    setRanges(found); setCur(0);
  }, [q, ok]);
  useEffect(() => {
    if (!ok) return;
    const H = (globalThis as any).Highlight, hl = (CSS as any).highlights;
    hl.set('viewer-hit', new H(...ranges)); hl.set('viewer-cur', new H(...(ranges[cur] ? [ranges[cur]] : [])));
    (ranges[cur]?.startContainer.parentElement as HTMLElement | null)?.scrollIntoView({ block: 'center' });
    return () => { hl.delete('viewer-hit'); hl.delete('viewer-cur'); };
  }, [ranges, cur, ok]);
  const go = (i: number) => { if (ranges.length) setCur((i + ranges.length) % ranges.length); };
  return (
    <>
      {ok && <div className="viewer-tools" role="toolbar" aria-label="Recherche">
        <input type="search" className="input viewer-q" placeholder="Rechercher dans le document" aria-label="Rechercher dans le document" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(cur + (e.shiftKey ? -1 : 1)); } }} />
        {q.trim().length >= 2 && <>
          <span className="small muted" role="status" aria-live="polite">{ranges.length ? `${cur + 1} sur ${ranges.length}` : 'Aucun résultat'}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => go(cur - 1)} disabled={!ranges.length} aria-label="Résultat précédent">↑</button>
          <button className="btn btn-ghost btn-sm" onClick={() => go(cur + 1)} disabled={!ranges.length} aria-label="Résultat suivant">↓</button>
        </>}
      </div>}
      <div ref={root} className="viewer-searchable">{children}</div>
    </>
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
    case 'pdf': return <Suspense fallback={<Loading />}><PdfViewer url={view} name={file.name} onSend={file.share ? (f) => file.share!(f) : undefined} /></Suspense>;
    case 'audio': return <div className="viewer-msg"><audio src={view} controls autoPlay style={{ width: '100%' }} /></div>;
    case 'video': return <video className="viewer-video" src={view} controls playsInline />;
    case 'text': case 'csv': return <Searchable><TextView url={view} csv={kind === 'csv'} /></Searchable>;
    case 'docx': return <Searchable><DocxView url={view} /></Searchable>;
    case 'xlsx': return <Searchable><XlsxView url={view} /></Searchable>;
    case 'pptx': return <Searchable><PptxView url={view} /></Searchable>;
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
