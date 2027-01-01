import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fileUrl, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { onSocket } from '../../lib/socket';
import { Avatar, Modal, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { STATUS_BG } from './chatUtils';

export interface Status { id: number; user_id: number; kind: 'text' | 'image'; body: string | null; bg: string; file_id: number | null; created_at: string; expires_at: string; seen?: boolean; view_count?: number; audience?: string }
interface Person { id: number; first_name: string; last_name: string; avatar_file_id: number | null }
interface Group { user: Person; statuses: Status[]; all_seen: boolean }

const DURATION_MS = 6000;
const cid = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** Rangée de statuts en haut des discussions : « Mon statut » puis ceux des contacts (non vus d'abord). */
export function StatusRail() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['statuses'], queryFn: () => api.get<{ mine: Status[]; feed: Group[] }>('/status'), refetchInterval: 120_000 });
  const [viewing, setViewing] = useState<{ groups: Group[]; index: number } | null>(null);
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    const refresh = () => qc.invalidateQueries({ queryKey: ['statuses'] });
    const offs = [onSocket('status', refresh), onSocket('status_view', refresh)];
    return () => offs.forEach((o) => o());
  }, [qc]);

  if (!q.data) return null;
  const u = me!.user;
  const mineGroup: Group = { user: { id: u.id, first_name: u.first_name, last_name: u.last_name, avatar_file_id: u.avatar_file_id }, statuses: q.data.mine, all_seen: true };
  const feed = q.data.feed;

  return (
    <div className="status-rail" aria-label="Statuts">
      <div className="status-chip">
        <button className="status-open" onClick={() => (q.data.mine.length ? setViewing({ groups: [mineGroup], index: 0 }) : setComposing(true))}>
          <span className={`status-ring mine ${q.data.mine.length ? 'has' : ''}`}><Avatar first={u.first_name} last={u.last_name} fileId={u.avatar_file_id} /></span>
          <span className="status-name">Mon statut</span><span className="sr-only">{q.data.mine.length ? ' : voir' : ' : publier'}</span>
        </button>
        <button className="status-add" aria-label="Nouveau statut" title="Nouveau statut" onClick={() => setComposing(true)}><I.plus size={13} /></button>
      </div>
      {feed.map((g, i) => (
        <div className="status-chip" key={g.user.id}>
          <button className="status-open" title={`${g.user.first_name} ${g.user.last_name}`} onClick={() => setViewing({ groups: feed, index: i })}>
            <span className={`status-ring ${g.all_seen ? 'seen' : ''}`}><Avatar first={g.user.first_name} last={g.user.last_name} fileId={g.user.avatar_file_id} /></span>
            <span className="status-name">{g.user.first_name}</span><span className="sr-only">{g.all_seen ? ' : statut vu' : ' : nouveau statut'}</span>
          </button>
        </div>))}
      {feed.length === 0 && <p className="status-hint">Les statuts de tes contacts s’affichent ici pendant 24 h.</p>}
      {viewing && <StatusViewer groups={viewing.groups} start={viewing.index} mine={viewing.groups[0]?.user.id === u.id} onClose={() => { setViewing(null); qc.invalidateQueries({ queryKey: ['statuses'] }); }} />}
      {composing && <StatusComposer onClose={() => setComposing(false)} />}
    </div>
  );
}

/** Lecture plein écran : barres de progression, avance automatique, tap à gauche/droite, flèches du clavier, réponse privée. */
export function StatusViewer({ groups, start, mine, onClose }: { groups: Group[]; start: number; mine: boolean; onClose: () => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [gi, setGi] = useState(start);
  const g = groups[gi];
  const firstUnseen = Math.max(0, g?.statuses.findIndex((s) => !s.seen) ?? 0);
  const [si, setSi] = useState(mine ? 0 : firstUnseen);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState('');
  const [viewers, setViewers] = useState<any[] | null>(null);
  const viewed = useRef(new Set<number>());
  const s = g?.statuses[si];

  const next = useCallback(() => {
    setProgress(0);
    if (si + 1 < g.statuses.length) setSi(si + 1);
    else if (gi + 1 < groups.length) { const ng = groups[gi + 1]; setGi(gi + 1); setSi(Math.max(0, ng.statuses.findIndex((x) => !x.seen))); }
    else onClose();
  }, [si, gi, g, groups, onClose]);
  const prev = () => {
    setProgress(0);
    if (si > 0) setSi(si - 1);
    else if (gi > 0) { setGi(gi - 1); setSi(groups[gi - 1].statuses.length - 1); }
  };

  // Vue enregistrée une fois par statut (jamais pour ses propres statuts)
  useEffect(() => {
    if (!s || mine || s.seen || viewed.current.has(s.id)) return;
    viewed.current.add(s.id);
    api.post(`/status/${s.id}/view`, {}).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps -- se relance au changement de statut (id) seulement, pas à chaque nouvel objet `s`
  }, [s?.id, mine]);

  // Avance automatique (en pause pendant la saisie d'une réponse ou un appui long)
  const hold = paused || reply.length > 0 || viewers !== null;
  useEffect(() => {
    if (!s || hold) return;
    const step = 50;
    const t = window.setInterval(() => setProgress((p) => { const n = p + step / DURATION_MS; if (n >= 1) { window.clearInterval(t); window.setTimeout(next, 0); return 1; } return n; }), step);
    return () => window.clearInterval(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- se relance au changement de statut (id) seulement, pas à chaque nouvel objet `s`
  }, [s?.id, hold, next]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') { if (e.key === 'Escape') onClose(); return; }
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  });

  const send = useMutation({
    mutationFn: (body: string) => api.post(`/status/${s!.id}/reply`, { body, client_id: cid() }),
    onSuccess: () => { setReply(''); toast('Réponse envoyée en message privé', 'success'); qc.invalidateQueries({ queryKey: ['conversations'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/status/${s!.id}`),
    onSuccess: () => { toast('Statut supprimé', 'success'); qc.invalidateQueries({ queryKey: ['statuses'] }); onClose(); },
  });
  const openViewers = async () => { try { setViewers(await api.get(`/status/${s!.id}/views`)); } catch (e) { toast(errMsg(e), 'error'); } };

  if (!s) return null;
  const theme = STATUS_BG[s.bg] ?? STATUS_BG.marial;
  const left = Math.max(0, Math.round((Date.parse(s.expires_at) - Date.now()) / 3600_000));

  return createPortal(
    <div className="status-viewer" role="dialog" aria-modal="true" aria-label={`Statut de ${g.user.first_name} ${g.user.last_name}`}>
      <div className="status-stage" style={{ background: s.kind === 'text' ? theme.bg : '#020F24', color: s.kind === 'text' ? theme.fg : '#fff' }}
        onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
        <div className="status-bars">{g.statuses.map((x, i) => <i key={x.id}><b style={{ width: `${i < si ? 100 : i === si ? progress * 100 : 0}%` }} /></i>)}</div>
        <div className="status-top">
          <Avatar first={g.user.first_name} last={g.user.last_name} fileId={g.user.avatar_file_id} />
          <div className="grow"><strong>{mine ? 'Mon statut' : `${g.user.first_name} ${g.user.last_name}`}</strong><small>{relative(s.created_at)}{mine && ` · disparaît dans ${left} h`}{mine && s.audience === 'promo' && ' · visible de ma promo'}</small></div>
          {mine && <button className="status-icon" aria-label="Supprimer ce statut" onClick={() => confirm('Supprimer ce statut ?') && remove.mutate()}><I.trash size={18} /></button>}
          <button className="status-icon" aria-label="Fermer" onClick={onClose}><I.x size={20} /></button>
        </div>
        <button className="status-tap left" aria-label="Statut précédent" onClick={prev} />
        <button className="status-tap right" aria-label="Statut suivant" onClick={next} />
        {s.kind === 'image' && s.file_id ? (
          <div className="status-photo"><img src={fileUrl(s.file_id, true)} alt={s.body ?? `Statut de ${g.user.first_name}`} />{s.body && <p>{s.body}</p>}</div>
        ) : <div className={`status-text ${(s.body?.length ?? 0) > 140 ? 'long' : ''}`}>{s.body}</div>}
        <div className="status-foot">
          {mine ? (
            <button className="status-views" onClick={openViewers}><I.eye size={16} /> Vu par {s.view_count ?? 0}</button>
          ) : (
            <form className="status-reply" onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(reply.trim()); }}>
              <input aria-label={`Répondre à ${g.user.first_name}`} placeholder={`Répondre à ${g.user.first_name}…`} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={2000} />
              <button type="button" className="status-icon round" aria-label="Envoyer un cœur" onClick={() => send.mutate('❤️')}>❤️</button>
              <button type="submit" className="status-icon round" aria-label="Envoyer la réponse" disabled={!reply.trim() || send.isPending}><I.send size={17} /></button>
            </form>)}
        </div>
      </div>
      {viewers && (
        <Modal title={`Vu par ${viewers.length}`} onClose={() => setViewers(null)}>
          {viewers.length === 0 ? <p className="muted">Personne ne l’a encore vu.</p> : (
            <div className="stack">{viewers.map((v) => <div key={v.id} className="row"><Avatar first={v.first_name} last={v.last_name} fileId={v.avatar_file_id} /><span className="grow">{v.first_name} {v.last_name}</span><span className="small faint">{relative(v.viewed_at)}</span></div>)}</div>)}
          <p className="small muted" style={{ marginTop: 12 }}>Seul tu vois cette liste.</p>
        </Modal>)}
    </div>,
    document.body,
  );
}

/** Création d'un statut : texte sur fond coloré, ou photo avec légende ; public « mes contacts » ou « ma promo ». */
export function StatusComposer({ onClose }: { onClose: () => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [kind, setKind] = useState<'text' | 'image'>('text');
  const [body, setBody] = useState('');
  const [bg, setBg] = useState('marial');
  const [audience, setAudience] = useState<'contacts' | 'promo'>('contacts');
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const publish = useMutation({
    mutationFn: async () => {
      let file_id: number | null = null;
      if (kind === 'image') file_id = (await api.upload(photo!.file, 'status')).id;
      return api.post('/status', { kind, body: body.trim(), bg, audience, file_id });
    },
    onSuccess: () => { toast('Statut publié pour 24 h', 'success'); qc.invalidateQueries({ queryKey: ['statuses'] }); onClose(); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const theme = STATUS_BG[bg];
  const ready = kind === 'text' ? body.trim().length > 0 : !!photo;

  return createPortal(
    <div className="status-viewer" role="dialog" aria-modal="true" aria-label="Nouveau statut">
      <div className="status-stage composer" style={{ background: kind === 'text' ? theme.bg : '#020F24', color: kind === 'text' ? theme.fg : '#fff' }}>
        <div className="status-top">
          <button className="status-icon" aria-label="Annuler" onClick={onClose}><I.x size={20} /></button>
          <div className="grow" />
          <div className="status-mode" role="group" aria-label="Type de statut">
            <button aria-pressed={kind === 'text'} onClick={() => setKind('text')}><I.type size={15} /> Texte</button>
            <button aria-pressed={kind === 'image'} onClick={() => { setKind('image'); if (!photo) fileRef.current?.click(); }}><I.camera size={15} /> Photo</button>
          </div>
        </div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setPhoto({ file: f, url: URL.createObjectURL(f) }); setKind('image'); } e.target.value = ''; }} />
        {kind === 'text' ? (
          <textarea className={`status-text-input ${body.length > 140 ? 'long' : ''}`} autoFocus aria-label="Texte du statut" placeholder="Quoi de neuf sur le campus ?" maxLength={700} value={body} onChange={(e) => setBody(e.target.value)} style={{ color: theme.fg }} />
        ) : photo ? (
          <div className="status-photo"><img src={photo.url} alt="Aperçu du statut" /><button className="status-icon change" onClick={() => fileRef.current?.click()}>Changer</button></div>
        ) : <button className="status-pick" onClick={() => fileRef.current?.click()}><I.camera size={36} /><span>Choisir une photo</span></button>}
        {kind === 'text' && <div className="status-swatches" role="radiogroup" aria-label="Couleur de fond">{Object.entries(STATUS_BG).map(([k, v]) => <button key={k} role="radio" aria-checked={bg === k} aria-label={v.label} style={{ background: v.bg }} onClick={() => setBg(k)} />)}</div>}
        <div className="status-foot">
          {kind === 'image' && <input className="status-caption" aria-label="Légende" placeholder="Ajouter une légende…" maxLength={700} value={body} onChange={(e) => setBody(e.target.value)} />}
          <div className="status-publish">
            <select aria-label="Qui peut voir ce statut" value={audience} onChange={(e) => setAudience(e.target.value as any)}>
              <option value="contacts">👥 Mes contacts</option>
              <option value="promo">🎓 Ma promo et mes contacts</option>
            </select>
            <button className="status-go" disabled={!ready || publish.isPending} onClick={() => publish.mutate()}>{publish.isPending ? 'Publication…' : 'Publier'} <I.send size={15} /></button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
