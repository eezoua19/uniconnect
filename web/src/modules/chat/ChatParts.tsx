// Éléments de la messagerie : ligne de conversation, coches de lecture, avatar, signalement et nouvelle conversation.
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar, Button, Field, Modal, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar } from '../../components/Person';
import { TICK_LABEL, listStamp, previewText, tickFor, type Tick } from './chatUtils';
import { GroupAvatar } from './ChatInfo';

export function ConvItem({ conv: c, active, typingUser, myId, onOpen }: { conv: any; active: boolean; typingUser?: number; myId: number; onOpen: () => void }) {
  const last = c.last_message;
  const mine = last && last.sender_id === myId;
  const sender = last && !mine && c.kind === 'group' ? c.members.find((m: any) => m.id === last.sender_id) : null;
  const typist = typingUser ? c.members.find((m: any) => m.id === typingUser) : null;
  const other = c.kind === 'direct' ? c.members.find((m: any) => m.id !== myId) : null;
  return (
    <div className="chat-item-wrap"><button className={`chat-item ${active ? 'active' : ''} ${c.unread > 0 ? 'unread' : ''}`} onClick={onOpen}>
      <ConvAvatar conv={c} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="chat-item-top"><strong>{c.display_title}</strong><span className={`chat-stamp ${c.unread > 0 ? 'hot' : ''}`}>{listStamp(last?.created_at ?? c.created_at)}</span></div>
        <div className="chat-item-bottom">
          {typist ? <span className="chat-preview typing">{c.kind === 'group' ? `${typist.first_name} écrit…` : 'écrit…'}</span> : (
            <span className="chat-preview">
              {mine && <Ticks state={tickFor(last, c.others_delivered_id ?? 0, c.others_read_id ?? 0)} />}
              {sender && `${sender.first_name} : `}{previewText(last)}
            </span>)}
          {c.unread > 0 && <span className="chat-unread" aria-label={`${c.unread} non lu${c.unread > 1 ? 's' : ''}`}>{c.unread > 99 ? '99+' : c.unread}</span>}
        </div>
      </div>
    </button>{other && <PersonAvatar person={other} className="chat-item-photo"><span /></PersonAvatar>}</div>
  );
}

export function Ticks({ state }: { state: Tick }) {
  const label = TICK_LABEL[state];
  if (state === 'pending') return <span className="ticks" role="img" title={label} aria-label={label}><I.clock size={13} /></span>;
  if (state === 'failed') return <span className="ticks failed" role="img" title={label} aria-label={label}><I.alert size={13} /></span>;
  return <span className={`ticks ${state}`} role="img" title={label} aria-label={label}>{state === 'sent' ? <I.check size={15} /> : <I.checks size={16} />}</span>;
}

export function ConvAvatar({ conv, size, open }: { conv: any; size?: 'sm'; open?: boolean }) {
  const { me } = useAuth();
  const others = conv.members.filter((m: any) => m.id !== me!.user.id);
  if (conv.kind === 'group') return <GroupAvatar conv={conv} size={size} />;
  const o = others[0];
  return <div className="chat-av-wrap">{open && o ? <PersonAvatar person={o} /> : <Avatar first={o?.first_name} last={o?.last_name} fileId={o?.avatar_file_id} />}{o?.online && <span className="chat-online" title="En ligne" />}</div>;
}

export const nameColor = (id: number) => ['#1F5FD1', '#C8791E', '#2E9E6E', '#7A3FC2', '#C53A2E', '#12408F'][id % 6];

export function ReportModal({ onClose, onSubmit, busy }: { onClose: () => void; onSubmit: (r: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title="Signaler ce message" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={() => onSubmit(reason)}>Signaler</Button></>}>
      <p className="muted small" style={{ marginBottom: 12 }}>Seul ce message sera transmis aux modérateurs ; le reste de la conversation reste privé.</p>
      <Field label="Motif">{(id) => <textarea id={id} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
    </Modal>
  );
}

export function NewConversation({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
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

