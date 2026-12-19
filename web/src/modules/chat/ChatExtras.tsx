import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtTime } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Empty, ErrorBox, Field, ListSkeleton, Modal, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { findWhen, isVoice, listStamp, richParts } from './chatUtils';

export interface PollData { question: string; multiple: number; anonymous: boolean; closes_at: string | null; closed_at: string | null; people: number; mine?: number[]; options: { id: number; label: string; count: number; voters: number[] }[] }
export interface LinkPreview { url: string; title: string; description: string | null }
export interface Pin { id: number; sender_id: number; body: string | null; file_mime?: string | null }
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
export const when = (iso: string) => `${fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short' })} à ${fmtTime(iso)}`;
export const shortBody = (m: { body: string | null; file_mime?: string | null }) => m.body ?? (isVoice(m.file_mime) ? '🎤 Message vocal' : m.file_mime?.startsWith('image/') ? '📷 Photo' : '📎 Pièce jointe');

/** Texte d'un message : liens cliquables et membres cités mis en valeur. */
export function RichText({ text, names }: { text: string; names: string[] }) {
  return <span className="bubble-text">{richParts(text, names).map((p, i) => (p.kind === 'link' ? <a key={i} href={p.text} target="_blank" rel="noopener noreferrer nofollow">{p.text}</a>
    : p.kind === 'mention' ? <b key={i} className="mention">{p.text}</b> : p.text))}</span>;
}

/** Aperçu d'un lien. L'adresse réelle du site est toujours affichée : le titre, lui, est écrit par le site. */
export function LinkCard({ p }: { p: LinkPreview }) {
  return <a className="link-card" href={p.url} target="_blank" rel="noopener noreferrer nofollow"><small>{new URL(p.url).hostname}</small><strong>{p.title}</strong>{p.description && <span>{p.description}</span>}</a>;
}

export function PollCard({ id, poll, mine, nameOf, disabled, onChange }: { id: number; poll: PollData; mine: boolean; nameOf: (id: number) => string; disabled: boolean; onChange: (m: any) => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const myId = me!.user.id;
  const [open, setOpen] = useState(false);
  const act = useMutation({ mutationFn: (f: () => Promise<any>) => f(), onSuccess: onChange, onError: (e) => toast(errMsg(e), 'error') });
  const chosen = poll.anonymous ? poll.mine ?? [] : poll.options.filter((o) => o.voters.includes(myId)).map((o) => o.id);
  const people = poll.people;
  const vote = (oid: number) => {
    const next = chosen.includes(oid) ? chosen.filter((x) => x !== oid) : poll.multiple ? [...chosen, oid] : [oid];
    act.mutate(() => api.put(`/chat/messages/${id}/vote`, { option_ids: next }));
  };
  const closed = !!poll.closed_at;
  return (
    <div className="poll" role="group" aria-label={`Sondage : ${poll.question}`}>
      <strong className="poll-q">{poll.question}</strong>
      <small>{[closed ? 'Sondage terminé' : poll.multiple ? 'Plusieurs choix possibles' : 'Un seul choix', poll.anonymous && 'vote anonyme'].filter(Boolean).join(' · ')}</small>
      {!closed && poll.closes_at && <small>Fin du vote : {when(poll.closes_at)}</small>}
      {poll.options.map((o) => {
        const pct = people ? Math.round((o.count / people) * 100) : 0;
        return (
          <div key={o.id} className="poll-opt">
            <button role={poll.multiple ? 'checkbox' : 'radio'} aria-checked={chosen.includes(o.id)} disabled={closed || disabled || act.isPending} onClick={() => vote(o.id)} aria-label={`${o.label}, ${o.count} vote${o.count > 1 ? 's' : ''}`}>
              <span className={`poll-mark ${poll.multiple ? 'is-square' : ''}`} aria-hidden="true">{chosen.includes(o.id) && <I.check size={13} />}</span>
              <span className="grow">{o.label}</span><span className="poll-n">{o.count}</span>
            </button>
            <span className="poll-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
            {open && o.voters.length > 0 && <small className="poll-who">{o.voters.map(nameOf).join(', ')}</small>}
          </div>);
      })}
      <div className="poll-foot">
        {poll.anonymous ? <small>{people ? `${people} votant${people > 1 ? 's' : ''}` : 'Aucun vote'}</small> : <button className="link-btn" onClick={() => setOpen(!open)} disabled={!people} aria-expanded={open}>{people ? `${people} votant${people > 1 ? 's' : ''} · ${open ? 'masquer' : 'voir qui'}` : 'Aucun vote'}</button>}
        {mine && !closed && <button className="link-btn" onClick={() => confirm('Terminer ce sondage ? Plus personne ne pourra voter.') && act.mutate(() => api.post(`/chat/messages/${id}/poll/close`))}>Terminer</button>}
      </div>
    </div>
  );
}

export function PollModal({ convId, onClose }: { convId: number; onClose: () => void }) {
  const toast = useToast();
  const [cid] = useState(newId);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [end, setEnd] = useState('');
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const create = useMutation({ mutationFn: () => api.post(`/chat/conversations/${convId}/polls`, { question, options: filled, multiple, anonymous, closes_at: end ? new Date(end).toISOString() : null, client_id: cid }), onSuccess: onClose, onError: (e) => toast(errMsg(e), 'error') });
  const edit = (i: number, v: string) => setOptions((cur) => { const n = cur.map((o, k) => (k === i ? v : o)); if (n.at(-1)?.trim() && n.length < 10) n.push(''); return n; });
  return (
    <Modal title="Nouveau sondage" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={create.isPending} disabled={question.trim().length < 3 || filled.length < 2} onClick={() => create.mutate()}>Envoyer le sondage</Button></>}>
      <div className="stack">
        <TextField label="Question" maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} />
        {options.map((o, i) => <TextField key={i} label={`Choix ${i + 1}${i > 1 ? ' (facultatif)' : ''}`} maxLength={100} value={o} onChange={(e) => edit(i, e.target.value)} />)}
        <label className="row"><input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} /> Autoriser plusieurs choix</label>
        <label className="row"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> Vote anonyme</label>
        <TextField label="Fin du vote (facultatif)" type="datetime-local" min={localInput(new Date())} value={end} onChange={(e) => setEnd(e.target.value)} />
        <p className="muted small">{anonymous ? 'Les membres voient le nombre de votes, jamais qui a voté quoi.' : 'Les membres du groupe voient qui a voté quoi.'}</p>
      </div>
    </Modal>
  );
}

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** Programmer un message, voir et annuler ceux qui attendent. */
export function ScheduleModal({ convId, text, onClose, onDone }: { convId: number; text: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [body, setBody] = useState(text);
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 3600_000)));
  const key = ['scheduled', convId];
  const list = useQuery({ queryKey: key, queryFn: () => api.get(`/chat/conversations/${convId}/scheduled`) });
  const add = useMutation({
    mutationFn: () => api.post(`/chat/conversations/${convId}/scheduled`, { body, send_at: new Date(at).toISOString() }),
    onSuccess: (s) => { toast(`Message programmé pour ${when(s.send_at)}`, 'success'); setBody(''); qc.invalidateQueries({ queryKey: key }); onDone(); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/chat/scheduled/${id}`), onSettled: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title="Programmer un message" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button><Button variant="primary" loading={add.isPending} disabled={!body.trim() || !at} onClick={() => add.mutate()}>Programmer</Button></>}>
      <div className="stack">
        <Field label="Message à envoyer">{(id) => <textarea id={id} className="textarea" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <TextField label="Date et heure d’envoi" type="datetime-local" min={localInput(new Date())} value={at} onChange={(e) => setAt(e.target.value)} />
        {!!list.data?.length && <div className="stack" style={{ ['--gap' as any]: '8px' }}><h4 style={{ margin: 0 }}>En attente</h4>
          {list.data.map((s: any) => <div key={s.id} className="row sched-row"><div className="grow"><small className="muted">{when(s.send_at)}</small><div>{s.body}</div></div><Button variant="ghost" size="sm" icon aria-label={`Annuler le message programmé : ${s.body.slice(0, 40)}`} onClick={() => del.mutate(s.id)}><I.trash size={16} /></Button></div>)}</div>}
      </div>
    </Modal>
  );
}

/** Se faire rappeler un message. L'heure annoncée dans le texte est proposée, jamais enregistrée sans que la personne la voie. */
export function ReminderModal({ message: m, current, onClose, onSaved }: { message: { id: number; body: string | null; file_mime?: string | null; created_at: string }; current?: string; onClose: () => void; onSaved: (iso: string | null) => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [choices] = useState(() => {
    const now = Date.now(), said = findWhen(m.body, m.created_at), list: { label: string; at: Date }[] = [];
    if (said && said.getTime() - 30 * 60_000 > now + 60_000) list.push({ label: '30 minutes avant', at: new Date(said.getTime() - 30 * 60_000) });
    if (said) list.push({ label: `À l’heure dite, ${when(said.toISOString())}`, at: said });
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0);
    list.push({ label: 'Dans 1 heure', at: new Date(now + 3600_000) }, { label: 'Demain à 8 h', at: t });
    return list;
  });
  const [at, setAt] = useState(() => localInput(current ? new Date(current) : choices[0].at));
  const fail = (e: unknown) => toast(errMsg(e), 'error');
  const refresh = () => qc.invalidateQueries({ queryKey: ['reminders'] });
  const save = useMutation({ mutationFn: () => api.put(`/chat/messages/${m.id}/reminder`, { remind_at: new Date(at).toISOString() }), onSuccess: (r) => { toast(`Rappel prévu ${when(r.remind_at)}`, 'success'); refresh(); onSaved(r.remind_at); }, onError: fail });
  const del = useMutation({ mutationFn: () => api.del(`/chat/messages/${m.id}/reminder`), onSuccess: () => { toast('Rappel supprimé', 'success'); refresh(); onSaved(null); }, onError: fail });
  return (
    <Modal title="Me le rappeler" onClose={onClose} footer={<>{current && <Button variant="ghost" loading={del.isPending} onClick={() => del.mutate()}>Supprimer le rappel</Button>}<Button variant="primary" loading={save.isPending} disabled={!at} onClick={() => save.mutate()}>{current ? 'Enregistrer' : 'Créer le rappel'}</Button></>}>
      <div className="stack">
        <p className="remind-text">{shortBody(m)}</p>
        <div className="row wrap" role="group" aria-label="Moments proposés" style={{ gap: 8 }}>{choices.map((c) => <button key={c.label} type="button" className="remind-chip" aria-pressed={at === localInput(c.at)} onClick={() => setAt(localInput(c.at))}>{c.label}</button>)}</div>
        <TextField label="Date et heure du rappel" type="datetime-local" min={localInput(new Date())} value={at} onChange={(e) => setAt(e.target.value)} />
        <p className="muted small">Vous seul voyez ce rappel. Il arrive dans vos notifications, et sur votre appareil si vous les y avez autorisées.</p>
      </div>
    </Modal>
  );
}

export function ForwardModal({ messageId, onClose }: { messageId: number; onClose: () => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [cid] = useState(newId);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const convs = useQuery({ queryKey: ['conversations'], queryFn: () => api.get('/chat/conversations') });
  const list = (convs.data ?? []).filter((c: any) => !c.blocked && c.display_title.toLowerCase().includes(q.trim().toLowerCase()));
  const send = useMutation({
    mutationFn: () => api.post(`/chat/messages/${messageId}/forward`, { conversation_ids: picked, client_id: cid }),
    onSuccess: () => { toast('Message transféré', 'success'); qc.invalidateQueries({ queryKey: ['conversations'] }); onClose(); }, onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal title="Transférer à…" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={send.isPending} disabled={!picked.length} onClick={() => send.mutate()}>Transférer{picked.length > 1 ? ` (${picked.length})` : ''}</Button></>}>
      <div className="stack">
        <TextField label="Chercher une discussion" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="stack" style={{ ['--gap' as any]: 0 }}>
          {list.map((c: any) => <label key={c.id} className="row pick-row"><input type="checkbox" checked={picked.includes(c.id)} disabled={!picked.includes(c.id) && picked.length >= 5} onChange={() => setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))} /><span className="grow">{c.display_title}</span>{c.kind === 'group' && <small className="muted">Groupe</small>}</label>)}
          {!list.length && <p className="muted small">Aucune discussion ne correspond.</p>}
        </div>
        <p className="muted small">5 discussions au plus à la fois.</p>
      </div>
    </Modal>
  );
}

export function StarredModal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const list = useQuery({ queryKey: ['starred'], queryFn: () => api.get('/chat/starred'), staleTime: 0 });
  const reminders = useQuery({ queryKey: ['reminders'], queryFn: () => api.get('/chat/reminders'), staleTime: 0 });
  return (
    <Modal title="Messages favoris et rappels" onClose={onClose}>
      {!!reminders.data?.length && <div className="stack" style={{ ['--gap' as any]: '4px', marginBottom: 14 }}><h4 style={{ margin: 0 }}>Rappels à venir</h4>
        {reminders.data.map((r: any) => <button key={r.message_id} className="hit" onClick={() => { onClose(); nav(`/chat/${r.conversation_id}?m=${r.message_id}`); }}><small>{when(r.remind_at)}</small><span>{shortBody(r)}</span></button>)}<h4 style={{ margin: '8px 0 0' }}>Favoris</h4></div>}
      {list.isLoading ? <ListSkeleton rows={3} /> : list.error ? <ErrorBox error={list.error} /> : !list.data?.length ? <Empty title="Aucun favori" icon={<I.star size={30} />}>Gardez un message sous la main : ouvrez ses actions, puis « Ajouter aux favoris ». Vous seul voyez vos favoris.</Empty>
        : <div className="stack" style={{ ['--gap' as any]: '4px' }}>{list.data.map((m: any) => <button key={m.id} className="hit" onClick={() => { onClose(); nav(`/chat/${m.conversation_id}?m=${m.id}`); }}><small>{m.sender_name} · {m.title} · {listStamp(m.created_at)}</small><span>{shortBody(m)}</span></button>)}</div>}
    </Modal>
  );
}

/** Recherche dans la conversation ouverte. */
export function SearchPanel({ convId, nameOf, onJump, onClose }: { convId: number; nameOf: (id: number) => string; onJump: (id: number) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const t = q.trim();
  const hits = useQuery({ queryKey: ['conv-search', convId, t], queryFn: () => api.get(`/chat/conversations/${convId}/search?q=${encodeURIComponent(t)}`), enabled: t.length >= 2, staleTime: 0 });
  return (
    <div className="conv-search" role="search">
      <div className="row"><input className="input grow" autoFocus placeholder="Chercher dans cette discussion…" aria-label="Chercher dans cette discussion" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} value={q} onChange={(e) => setQ(e.target.value)} /><button className="chat-round ghost" aria-label="Fermer la recherche" onClick={onClose}><I.x size={17} /></button></div>
      {t.length >= 2 && hits.data && <div className="conv-hits" aria-live="polite">
        {hits.data.length === 0 ? <p className="muted small" style={{ padding: 8, margin: 0 }}>Aucun message trouvé.</p>
          : hits.data.map((m: any) => <button key={m.id} className="hit" onClick={() => onJump(m.id)}><small>{nameOf(m.sender_id)} · {listStamp(m.created_at)}</small><span>{m.body}</span></button>)}</div>}
    </div>
  );
}
