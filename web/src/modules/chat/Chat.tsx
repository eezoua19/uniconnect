import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtTime, fmtDate, fileUrl, fmtSize, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { getSocket, onSocket } from '../../lib/socket';
import { callsSupported, startCall, useCall } from '../../lib/call';
import { Avatar, Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

interface Msg { id: number | string; conversation_id: number; sender_id: number; body: string | null; client_id: string; created_at: string; deleted_at?: string | null; file_id?: number | null; file_name?: string; file_mime?: string; file_size?: number; pending?: boolean; failed?: boolean }

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function ChatPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const active = id ? Number(id) : null;
  const [creating, setCreating] = useState(false);
  const convs = useQuery({ queryKey: ['conversations'], queryFn: () => api.get('/chat/conversations'), refetchInterval: 45_000 });
  const [search, setSearch] = useState('');
  const results = useQuery({ queryKey: ['chat-search', search], queryFn: () => api.get(`/chat/search?q=${encodeURIComponent(search)}`), enabled: search.trim().length >= 2 });
  const current = convs.data?.find((c: any) => c.id === active);

  return (
    <div className="chat-layout">
      <h1 className="sr-only">Messagerie UniChat</h1>
      <aside className={`chat-list ${active ? 'has-active' : ''}`}>
        <div className="row spread" style={{ padding: '14px 16px' }}><h3>Messages</h3><Button size="sm" variant="primary" data-uni="chat-new" onClick={() => setCreating(true)}><I.plus size={15} /> Nouveau</Button></div>
        <div style={{ padding: '0 12px 10px' }}><input className="input" placeholder="Rechercher un message…" aria-label="Rechercher dans les conversations" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="chat-scroll">
          {search.trim().length >= 2 ? (
            results.data?.length ? results.data.map((m: any) => (
              <button key={m.id} className="chat-item" onClick={() => { setSearch(''); nav(`/chat/${m.conversation_id}`); }}>
                <div className="grow"><strong>{m.title ?? m.sender_name}</strong><div className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.sender_name} : {m.body}</div></div><span className="small faint">{relative(m.created_at)}</span>
              </button>)) : <div className="empty small">Aucun message trouvé.</div>
          ) : convs.isLoading ? <div style={{ padding: 12 }}><ListSkeleton rows={5} /></div> : convs.error ? <div style={{ padding: 12 }}><ErrorBox error={convs.error} /></div> : convs.data.length === 0 ? <Empty title="Aucune conversation" icon={<I.chat size={32} />}>Démarrez une discussion avec un camarade ou un enseignant.</Empty> : convs.data.map((c: any) => {
            return (
              <button key={c.id} className={`chat-item ${c.id === active ? 'active' : ''} ${c.unread > 0 ? 'unread' : ''}`} onClick={() => nav(`/chat/${c.id}`)}>
                <ConvAvatar conv={c} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row spread"><strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.display_title}</strong><span className="small faint">{c.last_message ? fmtTime(c.last_message.created_at) : ''}</span></div>
                  <div className="row spread"><span className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.last_message ? (c.last_message.body ?? 'Pièce jointe') : 'Nouvelle conversation'}</span>{c.unread > 0 && <span className="nav-count" key={c.unread}>{c.unread}</span>}</div>
                </div>
              </button>);
          })}
        </div>
      </aside>
      <section className={`chat-thread ${active ? 'has-active' : ''}`}>
        {active && current ? <Thread key={active} conv={current} onBack={() => nav('/chat')} /> : (
          <div className="grow" style={{ display: 'grid', placeItems: 'center' }}><Empty title="Sélectionnez une conversation" icon={<I.chat size={40} />}>Vos échanges sont privés : seuls les membres d’une conversation peuvent la lire.</Empty></div>)}
      </section>
      {creating && <NewConversation onClose={() => setCreating(false)} onCreated={(cid) => { setCreating(false); nav(`/chat/${cid}`); }} />}
    </div>
  );
}

function ConvAvatar({ conv }: { conv: any }) {
  const { me } = useAuth();
  const others = conv.members.filter((m: any) => m.id !== me!.user.id);
  if (conv.kind === 'group') return <span className="avatar" style={{ background: 'var(--navy-900)', color: '#fff' }}><I.users size={16} /></span>;
  const o = others[0];
  return <div style={{ position: 'relative' }}><Avatar first={o?.first_name} last={o?.last_name} fileId={o?.avatar_file_id} />{o?.online && <span style={{ position: 'absolute', right: 0, bottom: 0, width: 10, height: 10, borderRadius: 5, background: 'var(--success-500)', border: '2px solid var(--surface)' }} title="En ligne" />}</div>;
}

function Thread({ conv, onBack }: { conv: any; onBack: () => void }) {
  const call = useCall();
  const { me } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [reads, setReads] = useState<Record<number, number>>({});
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [info, setInfo] = useState(false);
  const [reporting, setReporting] = useState<Msg | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<number>(0);
  const lastTypingEmit = useRef(0);

  const load = useQuery({ queryKey: ['messages', conv.id], queryFn: () => api.get(`/chat/conversations/${conv.id}/messages`) });
  useEffect(() => {
    if (!load.data) return;
    // Fusionne l'historique serveur avec les messages en attente d'envoi
    setMsgs((cur) => {
      const server: Msg[] = load.data.messages;
      const known = new Set(server.map((m) => m.client_id));
      return [...server, ...cur.filter((m) => m.pending && !known.has(m.client_id))];
    });
    setReads(Object.fromEntries(load.data.reads.map((r: any) => [r.user_id, r.last_read_id])));
  }, [load.data]);

  const markRead = (last: number) => api.post(`/chat/conversations/${conv.id}/read`, { last_id: last }).then(() => { qc.invalidateQueries({ queryKey: ['conversations'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); }).catch(() => {});

  // Temps réel : nouveaux messages, lecture, saisie
  useEffect(() => {
    const offs = [
      onSocket('message', (m: Msg) => {
        if (m.conversation_id !== conv.id) return;
        setMsgs((cur) => {
          // Remplace la version optimiste (même client_id) pour éviter tout doublon
          const i = cur.findIndex((x) => x.client_id === m.client_id);
          if (i >= 0) { const next = [...cur]; next[i] = m; return next; }
          return [...cur, m];
        });
        if (m.sender_id !== me!.user.id) markRead(Number(m.id));
        else qc.invalidateQueries({ queryKey: ['conversations'] });
      }),
      onSocket('read', (r: any) => { if (r.conversationId === conv.id) setReads((cur) => ({ ...cur, [r.userId]: Math.max(cur[r.userId] ?? 0, r.lastReadId) })); }),
      onSocket('message_deleted', (r: any) => { if (r.conversationId === conv.id) setMsgs((cur) => cur.map((m) => (m.id === r.id ? { ...m, body: null, deleted_at: new Date().toISOString(), file_id: null } : m))); }),
      onSocket('typing', (t: any) => { if (t.conversationId === conv.id && t.userId !== me!.user.id) { setTyping(true); clearTimeout(typingTimer.current); typingTimer.current = window.setTimeout(() => setTyping(false), 3000); } }),
    ];
    return () => offs.forEach((o) => o());
  }, [conv.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
    const last = [...msgs].reverse().find((m) => typeof m.id === 'number');
    if (last && last.sender_id !== me!.user.id && (reads[me!.user.id] ?? 0) < Number(last.id)) markRead(Number(last.id));
  }, [msgs.length]);

  async function send(body: string, fileId?: number | null, clientId = uid(), retry = false) {
    if (!retry) setMsgs((cur) => [...cur, { id: `tmp-${clientId}`, conversation_id: conv.id, sender_id: me!.user.id, body, client_id: clientId, created_at: new Date().toISOString(), pending: true }]);
    else setMsgs((cur) => cur.map((m) => (m.client_id === clientId ? { ...m, failed: false, pending: true } : m)));
    try {
      const saved = await api.post(`/chat/conversations/${conv.id}/messages`, { body, file_id: fileId ?? null, client_id: clientId });
      setMsgs((cur) => { const i = cur.findIndex((x) => x.client_id === clientId); if (i < 0) return [...cur, saved]; const n = [...cur]; n[i] = saved; return n; });
      qc.invalidateQueries({ queryKey: ['conversations'] });
    } catch (e) {
      setMsgs((cur) => cur.map((m) => (m.client_id === clientId ? { ...m, pending: false, failed: true } : m)));
      toast(errMsg(e), 'error');
    }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); const t = text.trim(); if (!t) return; setText(''); send(t); };
  const onType = (v: string) => {
    setText(v);
    if (Date.now() - lastTypingEmit.current > 2000) { lastTypingEmit.current = Date.now(); getSocket()?.emit('typing', { conversationId: conv.id }); }
  };
  async function attach(file: File) {
    try { const up = await api.upload(file, 'chat'); await send('', up.id); } catch (e) { toast(errMsg(e), 'error'); }
  }
  const del = useMutation({ mutationFn: (id: number) => api.del(`/chat/messages/${id}`) });
  const report = useMutation({ mutationFn: (r: { m: Msg; reason: string }) => api.post(`/chat/messages/${r.m.id}/report`, { reason: r.reason }), onSuccess: () => { toast('Message signalé aux modérateurs', 'success'); setReporting(null); } });

  const others = conv.members.filter((m: any) => m.id !== me!.user.id);
  const otherRead = Math.min(...others.map((o: any) => reads[o.id] ?? 0), Infinity);

  // Séparateurs de jour
  const withDays = useMemo(() => msgs.map((m, i) => ({ m, newDay: i === 0 || new Date(m.created_at).toDateString() !== new Date(msgs[i - 1].created_at).toDateString() })), [msgs]);

  return (
    <>
      <header className="row" style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
        <Button variant="ghost" size="sm" icon className="chat-back" onClick={onBack} aria-label="Retour"><I.chevL /></Button>
        <ConvAvatar conv={conv} />
        <div className="grow"><strong>{conv.display_title}</strong><div className="small muted">{typing ? 'écrit…' : conv.kind === 'group' ? `${conv.members.length} membres` : others[0]?.online ? 'En ligne' : ''}{conv.context_entity === 'lost_item' && <> · <Badge kind="accent">À propos d’un objet perdu</Badge></>}</div></div>
        {conv.kind === 'direct' && others[0] && callsSupported() && <>
          <Button variant="ghost" size="sm" icon aria-label={`Appel vocal avec ${conv.display_title}`} title="Appel vocal" disabled={call.phase !== 'idle'} onClick={() => startCall(conv.id, conv.display_title, false)}><I.phone size={17} /></Button>
          <Button variant="ghost" size="sm" icon aria-label={`Appel vidéo avec ${conv.display_title}`} title="Appel vidéo" disabled={call.phase !== 'idle'} onClick={() => startCall(conv.id, conv.display_title, true)}><I.video size={17} /></Button>
        </>}
        <Button variant="ghost" size="sm" icon aria-label="Informations" onClick={() => setInfo(true)}><I.users size={17} /></Button>
      </header>
      <div className="chat-messages" ref={listRef}>
        {load.isLoading && <ListSkeleton rows={4} />}
        {load.error && <ErrorBox error={load.error} retry={() => load.refetch()} />}
        {withDays.map(({ m, newDay }) => {
          const mine = m.sender_id === me!.user.id;
          const sender = conv.members.find((x: any) => x.id === m.sender_id);
          const seen = mine && typeof m.id === 'number' && otherRead !== Infinity && otherRead >= m.id;
          return (
            <div key={m.client_id ?? m.id}>
              {newDay && <div className="day-sep"><span>{fmtDate(m.created_at, { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>}
              <div className={`msg ${mine ? 'mine' : ''}`}>
                {!mine && conv.kind === 'group' && <div className="small faint" style={{ marginBottom: 2 }}>{sender ? `${sender.first_name} ${sender.last_name}` : 'Ancien membre'}</div>}
                <div className={`bubble ${m.pending ? 'pending' : ''} ${m.failed ? 'failed' : ''}`}>
                  {m.deleted_at ? <em className="faint">Message supprimé</em> : <>
                    {m.file_id && (m.file_mime?.startsWith('image/') ? <img src={fileUrl(m.file_id, true)} alt={m.file_name} style={{ maxWidth: 240, borderRadius: 8, display: 'block', marginBottom: m.body ? 6 : 0 }} /> : <a href={fileUrl(m.file_id)} className="row" style={{ color: 'inherit' }}><I.file size={16} /> {m.file_name} <span className="small faint">{fmtSize(m.file_size)}</span></a>)}
                    {m.body && <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.body}</span>}</>}
                </div>
                <div className="small faint msg-meta">
                  {fmtTime(m.created_at)}{m.pending && ' · envoi…'}{seen && ' · vu'}
                  {m.failed && <> · <button className="link-btn" onClick={() => send(m.body ?? '', m.file_id, m.client_id, true)}>Réessayer</button></>}
                  {!mine && !m.deleted_at && <button className="link-btn" onClick={() => setReporting(m)}>Signaler</button>}
                  {mine && !m.deleted_at && typeof m.id === 'number' && <button className="link-btn" onClick={() => confirm('Supprimer ce message ?') && del.mutate(m.id as number)}>Supprimer</button>}
                </div>
              </div>
            </div>);
        })}
        {!load.isLoading && msgs.length === 0 && <div className="empty small">Aucun message. Dites bonjour 👋</div>}
        <div ref={endRef} />
      </div>
      {conv.blocked ? <div className="alert warning" style={{ margin: 12 }}>Cette conversation est bloquée.</div> : (
        <form className="row" onSubmit={submit} style={{ padding: 12, borderTop: '1px solid var(--border)', alignItems: 'flex-end' }}>
          <label className="btn btn-ghost btn-icon" aria-label="Joindre un fichier" style={{ cursor: 'pointer' }}><I.upload /><input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} /></label>
          <textarea className="textarea" rows={1} style={{ minHeight: 42, maxHeight: 140, resize: 'none' }} aria-label="Votre message" placeholder="Écrire un message…" value={text} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(e as any); } }} />
          <Button type="submit" variant="primary" icon aria-label="Envoyer" disabled={!text.trim()}><I.send /></Button>
        </form>)}
      {info && <ConversationInfo conv={conv} onClose={() => setInfo(false)} />}
      {reporting && <ReportModal onClose={() => setReporting(null)} onSubmit={(reason) => report.mutate({ m: reporting, reason })} busy={report.isPending} />}
    </>
  );
}

function ReportModal({ onClose, onSubmit, busy }: { onClose: () => void; onSubmit: (r: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title="Signaler ce message" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={() => onSubmit(reason)}>Signaler</Button></>}>
      <p className="muted small" style={{ marginBottom: 12 }}>Seul ce message sera transmis aux modérateurs ; le reste de la conversation reste privé.</p>
      <Field label="Motif">{(id) => <textarea id={id} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
    </Modal>
  );
}

function ConversationInfo({ conv, onClose }: { conv: any; onClose: () => void }) {
  const { me } = useAuth();
  const qc = useQueryClient(); const toast = useToast(); const nav = useNavigate();
  const owner = conv.kind === 'group';
  const other = conv.kind === 'direct' ? conv.members.find((m: any) => m.id !== me!.user.id) : null;
  const block = useMutation({ mutationFn: (blocked: boolean) => api.put(`/chat/blocks/${other.id}`, { blocked }), onSuccess: () => { toast(conv.blocked ? 'Utilisateur débloqué' : 'Utilisateur bloqué', 'success'); qc.invalidateQueries({ queryKey: ['conversations'] }); onClose(); } });
  const leave = useMutation({ mutationFn: () => api.del(`/chat/conversations/${conv.id}/members/${me!.user.id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['conversations'] }); nav('/chat'); } });
  return (
    <Modal title={conv.kind === 'group' ? conv.title : 'Conversation privée'} onClose={onClose}>
      <div className="stack">
        {conv.members.map((m: any) => <div key={m.id} className="row"><Avatar first={m.first_name} last={m.last_name} fileId={m.avatar_file_id} /><span className="grow">{m.first_name} {m.last_name}{m.id === me!.user.id && ' (vous)'}</span>{m.online && <Badge kind="success" dot>En ligne</Badge>}</div>)}
        <hr style={{ margin: '4px 0' }} />
        {other && <Button variant={conv.blocked ? 'secondary' : 'danger'} onClick={() => block.mutate(!conv.blocked)}>{conv.blocked ? 'Débloquer' : `Bloquer ${other.first_name}`}</Button>}
        {owner && <Button onClick={() => confirm('Quitter ce groupe ?') && leave.mutate()}>Quitter le groupe</Button>}
      </div>
    </Modal>
  );
}

function NewConversation({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [q, setQ] = useState('');
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<any[]>([]);
  const users = useQuery({ queryKey: ['chat-users', q], queryFn: () => api.get(`/chat/users?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const create = useMutation({
    mutationFn: (body: any) => api.post('/chat/conversations', body),
    onSuccess: (r) => onCreated(r.id), onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal title="Nouvelle conversation" onClose={onClose} footer={mode === 'group' ? <><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={create.isPending} disabled={title.trim().length < 2 || !picked.length} onClick={() => create.mutate({ kind: 'group', title, member_ids: picked.map((p) => p.id) })}>Créer le groupe</Button></> : undefined}>
      <div className="stack">
        <div className="segmented" role="group" style={{ alignSelf: 'flex-start' }}><button aria-pressed={mode === 'direct'} onClick={() => setMode('direct')}>Privée</button><button aria-pressed={mode === 'group'} onClick={() => setMode('group')}>Groupe</button></div>
        {mode === 'group' && <TextField label="Nom du groupe" value={title} onChange={(e) => setTitle(e.target.value)} />}
        {mode === 'group' && picked.length > 0 && <div className="row wrap">{picked.map((p) => <span key={p.id} className="badge accent">{p.first_name} {p.last_name}<button className="link-btn" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))} aria-label="Retirer">×</button></span>)}</div>}
        <TextField label="Rechercher une personne" placeholder="Nom ou prénom (2 lettres minimum)" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="stack" style={{ ['--gap' as any]: 0 }}>
          {users.data?.map((u: any) => (
            <button key={u.id} className="list-row clickable" style={{ background: 'none', border: 0, textAlign: 'left', width: 'calc(100% + 24px)', color: 'inherit' }}
              onClick={() => mode === 'direct' ? create.mutate({ kind: 'direct', user_id: u.id }) : !picked.some((p) => p.id === u.id) && setPicked([...picked, u])}>
              <Avatar first={u.first_name} last={u.last_name} /><div className="grow"><strong>{u.first_name} {u.last_name}</strong><div className="small muted">{u.role_name}{u.program_code ? ` · ${u.program_code} ${u.level_code}` : ''}</div></div>
            </button>))}
          {q.trim().length >= 2 && users.data?.length === 0 && <p className="muted small">Personne ne correspond.</p>}
        </div>
      </div>
    </Modal>
  );
}
