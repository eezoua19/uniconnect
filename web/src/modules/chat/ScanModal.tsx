import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '../../components/ui';
import { I } from '../../components/icons';
import { imagesToPdf, scanPage } from '../../lib/imagesToPdf';

interface Shot { key: number; file: File; url: string }
let n = 0;

/** Photographier un document (une ou plusieurs pages) et l'envoyer comme un seul PDF. */
export function ScanModal({ onDone, onClose }: { onDone: (pdf: File) => void; onClose: () => void }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [bw, setBw] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const all = useRef<Shot[]>([]); all.current = shots;
  useEffect(() => () => all.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const add = (files: File[]) => setShots((cur) => [...cur, ...files.filter((f) => f.type.startsWith('image/')).map((file) => ({ key: ++n, file, url: URL.createObjectURL(file) }))].slice(0, 20));
  async function finish() {
    setBusy(true); setErr('');
    try {
      const pages = []; for (const s of shots) pages.push(await scanPage(s.file, bw));
      const d = new Date(); const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      onDone(new File([imagesToPdf(pages) as BlobPart], `Scan ${stamp}.pdf`, { type: 'application/pdf' }));
      onClose();
    } catch { setErr('Une photo n’a pas pu être traitée. Retirez-la et réessayez.'); setBusy(false); }
  }
  return (
    <Modal title="Scanner un document" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={() => input.current?.click()}><I.camera size={16} /> {shots.length ? 'Ajouter une page' : 'Prendre une photo'}</Button>
      <Button variant="primary" disabled={!shots.length} loading={busy} onClick={finish}>Créer le PDF{shots.length > 1 ? ` (${shots.length} pages)` : ''}</Button>
    </>}>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden data-testid="scan-input" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
      {!shots.length && <p className="muted">Posez le document à plat, bien éclairé, puis prenez-le en photo. Vous pouvez ajouter plusieurs pages : elles seront réunies dans un seul PDF.</p>}
      <ul className="scan-list">
        {shots.map((s, i) => (
          <li key={s.key} className="scan-shot">
            <img src={s.url} alt={`Page ${i + 1}`} />
            <button type="button" className="chat-round ghost scan-x" aria-label={`Retirer la page ${i + 1}`} onClick={() => { URL.revokeObjectURL(s.url); setShots((c) => c.filter((x) => x.key !== s.key)); }}><I.x size={16} /></button>
            <span className="scan-n">{i + 1}</span>
          </li>
        ))}
      </ul>
      {shots.length > 0 && <label className="row" style={{ gap: 8, marginTop: 10 }}><input type="checkbox" checked={bw} onChange={(e) => setBw(e.target.checked)} /> Noir et blanc contrasté (papier plus net)</label>}
      {err && <p className="muted small" role="alert" style={{ color: 'var(--danger-600, #C0392B)' }}>{err}</p>}
    </Modal>
  );
}
