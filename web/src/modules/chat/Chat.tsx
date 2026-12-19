import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as PtrEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fileUrl, fmtSize, fmtTime } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { getSocket, onSocket } from '../../lib/socket';
import { callsSupported, startCall, useCall } from '../../lib/call';
import { joinGroupCall, useGroupCall } from '../../lib/groupCall';
import { Avatar, Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar, openPerson } from '../../components/Person';
import { REACTIONS, SWIPE_REPLY_PX, TICK_LABEL, dayLabel, fmtClock, groupReactions, isVoice, listStamp, mentionQuery, previewText, tickFor, type Tick } from './chatUtils';
import { EmojiPicker } from '../../components/EmojiPicker';
import { VoicePlayer, useVoiceRecorder, voiceSupported } from './Voice';
import { StatusRail } from './Status';
import { ForwardModal, LinkCard, PollCard, PollModal, RichText, ScheduleModal, SearchPanel, StarredModal, shortBody, type LinkPreview, type Pin, type PollData } from './ChatExtras';

interface Reaction { user_id: number; emoji: string }
interface Msg {
  id: number | string; conversation_id: number; sender_id: number; body: string | null; client_id: string; created_at: string; deleted_at?: string | null;
  file_id?: number | null; file_name?: string; file_mime?: string; file_size?: number; pending?: boolean; failed?: boolean;
  reply_to?: { id: number; sender_id: number; body: string | null; deleted: boolean; has_file: boolean; voice?: boolean } | null;
  status_reply?: { id: number | null; preview: string; expired: boolean } | null;
  reactions?: Reaction[]; edited_at?: string | null; forwarded?: boolean; mentions?: number[]; preview?: LinkPreview | null; poll?: PollData | null;
}
const EDIT_MS = 60 * 60_000;   // même durée que côté serveur

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
type Filter = 'all' | 'unread' | 'groups';

/** Conversations où quelqu'un écrit en ce moment (indicateur « écrit… » dans la liste). */
function useTypingMap(myId: number) {
  const [typing, setTyping] = useState<Record<number, number>>({});
  useEffect(() => {
    const timers = new Map<number, number>();
    const off = onSocket('typing', (t: any) => {
      if (t.userId === myId) return;
      setTyping((cur) => ({ ...cur, [t.conversationId]: t.userId }));
      clearTimeout(timers.get(t.conversationId));
      timers.set(t.conversationId, window.setTimeout(() => setTyping((cur) => { const n = { ...cur }; delete n[t.conversationId]; return n; }), 3500));
    });
    const offMsg = onSocket('message', (m: any) => setTyping((cur) => { if (!(m.conversation_id in cur)) return cur; const n = { ...cur }; delete n[m.conversation_id]; return n; }));
    return () => { off(); offMsg(); timers.forEach((t) => clearTimeout(t)); };
  }, [myId]);
  return typing;
}

export function ChatPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me } = useAuth();
  const qc = useQueryClient();
  const myId = me!.user.id;
  const active = id ? Number(id) : null;
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const convs = useQuery({ queryKey: ['conversations'], queryFn: () => api.get('/chat/conversations'), refetchInterval: 45_000 });
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [starred, setStarred] = useState(false);
  const results = useQuery({ queryKey: ['chat-search', search], queryFn: () => api.get(`/chat/search?q=${encodeURIComponent(search)}`), enabled: search.trim().length >= 2 });
  const current = convs.data?.find((c: any) => c.id === active);
  const typing = useTypingMap(myId);

  // La liste suit le temps réel : nouveaux messages, accusés de réception et de lecture
  useEffect(() => {
    const refresh = () => qc.invalidateQueries({ queryKey: ['conversations'] });
    const offs = [onSocket('message', refresh), onSocket('delivered', refresh), onSocket('read', refresh), onSocket('message_deleted', refresh),
      // dernier message modifié : l'aperçu de la liste change (un vote ne recharge rien)
      onSocket('message_updated', (m: Msg) => { const l = qc.getQueryData<any[]>(['conversations'])?.find((c) => c.id === m.conversation_id)?.last_message; if (l?.id === m.id && l.body !== m.body) refresh(); })];
    return () => offs.forEach((o) => o());
  }, [qc]);

  const list: any[] = convs.data ?? [];
  const unreadCount = list.filter((c) => c.unread > 0).length;
  const shown = list.filter((c) => filter === 'all' || (filter === 'unread' ? c.unread > 0 || c.id === active : c.kind === 'group'));

  return (
    <div className="chat-layout">
      <h1 className="sr-only">Messagerie UniChat</h1>
      <aside className={`chat-list ${active ? 'has-active' : ''}`}>
        <div className="chat-list-head">
          <h2>Discussions</h2>
          <div className="row" style={{ gap: 8 }}>
            <button className="chat-round" aria-label="Rechercher dans les messages" aria-pressed={searching} onClick={() => { setSearching(!searching); setSearch(''); }}><I.search size={17} /></button>
            <button className="chat-round" aria-label="Messages favoris" onClick={() => setStarred(true)}><I.star size={17} /></button>
            <button className="chat-round primary" data-uni="chat-new" aria-label="Nouvelle discussion" onClick={() => setCreating(true)}><I.plus size={18} /></button>
          </div>
        </div>
        {searching && <div style={{ padding: '0 16px 10px' }}><input className="input" autoFocus placeholder="Rechercher un message…" aria-label="Rechercher dans les conversations" value={search} onChange={(e) => setSearch(e.target.value)} /></div>}
        <div className="chat-filters" role="group" aria-label="Filtrer les discussions">
          <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Toutes</button>
          <button aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>Non lues{unreadCount ? ` · ${unreadCount}` : ''}</button>
          <button aria-pressed={filter === 'groups'} onClick={() => setFilter('groups')}>Groupes</button>
        </div>
        <div className="chat-scroll">
          {!searching && <StatusRail />}
          {search.trim().length >= 2 ? (
            results.data?.length ? results.data.map((m: any) => (
              <button key={m.id} className="chat-item" onClick={() => { setSearch(''); setSearching(false); nav(`/chat/${m.conversation_id}?m=${m.id}`); }}>
                <div className="grow" style={{ minWidth: 0 }}><div className="chat-item-top"><strong>{m.title ?? m.sender_name}</strong><span className="chat-stamp">{listStamp(m.created_at)}</span></div><div className="chat-preview">{m.sender_name} : {m.body}</div></div>
              </button>)) : <div className="empty small">Aucun message trouvé.</div>
          ) : convs.isLoading ? <div style={{ padding: 12 }}><ListSkeleton rows={5} /></div> : convs.error ? <div style={{ padding: 12 }}><ErrorBox error={convs.error} /></div> : list.length === 0 ? <Empty title="Aucune conversation" icon={<I.chat size={32} />}>Démarrez une discussion avec un camarade ou un enseignant.</Empty>
            : shown.length === 0 ? <div className="empty small">{filter === 'unread' ? 'Tout est lu 👌' : 'Aucun groupe pour l’instant.'}</div>
            : shown.map((c: any) => <ConvItem key={c.id} conv={c} active={c.id === active} typingUser={typing[c.id]} myId={myId} onOpen={() => nav(`/chat/${c.id}`)} />)}
        </div>
      </aside>
      <section className={`chat-thread ${active ? 'has-active' : ''}`}>
        {active && current ? <Thread key={active} conv={current} typingUser={typing[active]} onBack={() => nav('/chat')} /> : (
          <div className="grow chat-wall" style={{ display: 'grid', placeItems: 'center' }}><Empty title="Sélectionnez une discussion" icon={<I.chat size={40} />}>Vos échanges sont privés : seuls les membres d’une conversation peuvent la lire.</Empty></div>)}
      </section>
      {starred && <StarredModal onClose={() => setStarred(false)} />}
      {creating && <NewConversation onClose={() => setCreating(false)} onCreated={(cid) => { setCreating(false); nav(`/chat/${cid}`); }} />}
    </div>
  );
}

function ConvItem({ conv: c, active, typingUser, myId, onOpen }: { conv: any; active: boolean; typingUser?: number; myId: number; onOpen: () => void }) {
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

function ConvAvatar({ conv, size, open }: { conv: any; size?: 'sm'; open?: boolean }) {
  const { me } = useAuth();
  const others = conv.members.filter((m: any) => m.id !== me!.user.id);
  if (conv.kind === 'group') return <span className={`avatar chat-av group ${size ?? ''}`}><I.users size={18} /></span>;
  const o = others[0];
  return <div className="chat-av-wrap">{open && o ? <PersonAvatar person={o} /> : <Avatar first={o?.first_name} last={o?.last_name} fileId={o?.avatar_file_id} />}{o?.online && <span className="chat-online" title="En ligne" />}</div>;
}

const nameColor = (id: number) => ['#1F5FD1', '#C8791E', '#2E9E6E', '#7A3FC2', '#C53A2E', '#12408F'][id % 6];

function Thread({ conv, typingUser, onBack }: { conv: any; typingUser?: number; onBack: () => void }) {
  const call = useCall();
  const gcall = useGroupCall();
  const [params, setParams] = useSearchParams();
  const { me } = useAuth();
  const myId = me!.user.id;
  const qc = useQueryClient(); const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [reads, setReads] = useState<Record<number, number>>({});
  const [delivered, setDelivered] = useState<Record<number, number>>({});
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [picker, setPicker] = useState<number | null>(null);
  const [sel, setSel] = useState<number | string | null>(null); // écran tactile : un appui sur la bulle affiche ses actions
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [info, setInfo] = useState(false);
  const [reporting, setReporting] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [forwarding, setForwarding] = useState<number | null>(null);
  const [panel, setPanel] = useState<'poll' | 'schedule' | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [pins, setPins] = useState<Pin[]>([]);
  const [pinAt, setPinAt] = useState(0);
  const [stars, setStars] = useState<Set<number>>(new Set());
  const [older, setOlder] = useState(false);          // il reste des messages plus anciens à charger
  const [flash, setFlash] = useState<number | null>(null);
  const [cite, setCite] = useState<{ start: number; query: string; at: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const keep = useRef<{ jump?: number; height?: number } | null>(null);   // où se placer après un chargement, au lieu du bas
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastTypingEmit = useRef(0);

  const load = useQuery({ queryKey: ['messages', conv.id], queryFn: () => api.get(`/chat/conversations/${conv.id}/messages`) });
  useEffect(() => {
    if (!load.data) return;
    // Fusionne l'historique serveur avec les messages en attente d'envoi
    setMsgs((cur) => {
      const server: Msg[] = load.data.messages;
      const known = new Set(server.map((m) => m.client_id));
      // les messages plus anciens déjà chargés restent affichés, sauf s'il manquerait des messages entre les deux
      const first = Number(server[0]?.id ?? 0);
      const loaded = cur.filter((m) => typeof m.id === 'number');
      const old = loaded.some((m) => Number(m.id) >= first) ? loaded.filter((m) => Number(m.id) < first) : [];
      if (!old.length) setOlder(!!load.data.more);
      return [...old, ...server, ...cur.filter((m) => (m.pending || m.failed) && !known.has(m.client_id))];
    });
    setPins(load.data.pins ?? []); setStars(new Set(load.data.starred ?? []));
    setReads(Object.fromEntries(load.data.reads.map((r: any) => [r.user_id, r.last_read_id])));
    setDelivered(Object.fromEntries(load.data.reads.map((r: any) => [r.user_id, r.last_delivered_id ?? r.last_read_id])));
  }, [load.data]);

  const replace = (m: Msg) => setMsgs((cur) => cur.map((x) => (x.id === m.id ? m : x)));

  const reveal = (id: number) => {
    boxRef.current?.querySelector(`[data-mid="${id}"]`)?.scrollIntoView({ block: 'center' });
    setFlash(id); window.setTimeout(() => setFlash((f) => (f === id ? null : f)), 1800);
  };
  /** Va à un message, même ancien : charge la discussion depuis cet endroit si besoin. */
  async function jump(id: number) {
    if (msgs.some((m) => m.id === id)) return reveal(id);
    try {
      const r = await api.get(`/chat/conversations/${conv.id}/messages?from=${id}`);
      if (!r.messages.some((m: Msg) => m.id === id)) return toast('Ce message n’est plus accessible', 'error');
      keep.current = { jump: id };
      setMsgs((cur) => [...r.messages, ...cur.filter((m) => m.pending || m.failed)]); setOlder(r.more);
    } catch (e) { toast(errMsg(e), 'error'); }
  }
  async function loadOlder() {
    const first = msgs.find((m) => typeof m.id === 'number'); if (!first) return;
    try {
      const r = await api.get(`/chat/conversations/${conv.id}/messages?before=${first.id}`);
      keep.current = { height: boxRef.current?.scrollHeight ?? 0 };
      setMsgs((cur) => [...r.messages.filter((m: Msg) => !cur.some((x) => x.id === m.id)), ...cur]); setOlder(r.more);
    } catch (e) { toast(errMsg(e), 'error'); }
  }
  // lien direct vers un message (recherche générale, favoris)
  const target = Number(params.get('m')) || null;
  useEffect(() => { if (target && msgs.length) { setParams({}, { replace: true }); void jump(target); } }, [target, msgs.length > 0]);

  const markRead = (last: number) => api.post(`/chat/conversations/${conv.id}/read`, { last_id: last }).then(() => { qc.invalidateQueries({ queryKey: ['conversations'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); }).catch(() => {});

  // Temps réel : nouveaux messages, reçu, lu, réactions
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
        if (m.sender_id !== myId) markRead(Number(m.id));
      }),
      onSocket('message_updated', (m: Msg) => { if (m.conversation_id === conv.id) replace(m); }),
      onSocket('pins', (r: any) => { if (r.conversationId === conv.id) { setPins(r.pins); setPinAt(0); } }),
      onSocket('read', (r: any) => { if (r.conversationId === conv.id) { setReads((cur) => ({ ...cur, [r.userId]: Math.max(cur[r.userId] ?? 0, r.lastReadId) })); setDelivered((cur) => ({ ...cur, [r.userId]: Math.max(cur[r.userId] ?? 0, r.lastReadId) })); } }),
      onSocket('delivered', (r: any) => { if (r.conversationId === conv.id) setDelivered((cur) => ({ ...cur, [r.userId]: Math.max(cur[r.userId] ?? 0, r.lastDeliveredId) })); }),
      onSocket('reaction', (r: any) => { if (r.conversationId === conv.id) setMsgs((cur) => cur.map((m) => (m.id === r.messageId ? { ...m, reactions: r.reactions } : m))); }),
      onSocket('message_deleted', (r: any) => { if (r.conversationId === conv.id) setMsgs((cur) => cur.map((m) => (m.id === r.id ? { ...m, body: null, deleted_at: new Date().toISOString(), file_id: null, reactions: [] } : m))); }),
    ];
    return () => offs.forEach((o) => o());
  }, [conv.id]);

  useEffect(() => {
    const k = keep.current; keep.current = null;
    if (k?.jump) reveal(k.jump);
    else if (k?.height !== undefined && boxRef.current) boxRef.current.scrollTop += boxRef.current.scrollHeight - k.height;
    else if (!target) endRef.current?.scrollIntoView({ block: 'end' });
    const last = [...msgs].reverse().find((m) => typeof m.id === 'number');
    if (last && last.sender_id !== myId && (reads[myId] ?? 0) < Number(last.id)) markRead(Number(last.id));
  }, [msgs.length, msgs[0]?.id]);
  // menu d'actions ouvert sous le dernier message : le garder visible
  useEffect(() => { if (menu) boxRef.current?.querySelector('.msg-menu')?.scrollIntoView({ block: 'nearest' }); }, [menu]);

  async function send(body: string, fileId?: number | null, clientId = uid(), retry = false, reply: Msg | null = null) {
    const replyInfo = reply && typeof reply.id === 'number' ? { id: reply.id, sender_id: reply.sender_id, body: reply.body, deleted: !!reply.deleted_at, has_file: !!reply.file_id, voice: isVoice(reply.file_mime) } : null;
    if (!retry) setMsgs((cur) => [...cur, { id: `tmp-${clientId}`, conversation_id: conv.id, sender_id: myId, body, client_id: clientId, created_at: new Date().toISOString(), pending: true, reply_to: replyInfo }]);
    else setMsgs((cur) => cur.map((m) => (m.client_id === clientId ? { ...m, failed: false, pending: true } : m)));
    try {
      const saved = await api.post(`/chat/conversations/${conv.id}/messages`, { body, file_id: fileId ?? null, client_id: clientId, reply_to_id: replyInfo?.id ?? null });
      setMsgs((cur) => { const i = cur.findIndex((x) => x.client_id === clientId); if (i < 0) return [...cur, saved]; const n = [...cur]; n[i] = saved; return n; });
      qc.invalidateQueries({ queryKey: ['conversations'] });
    } catch (e) {
      setMsgs((cur) => cur.map((m) => (m.client_id === clientId ? { ...m, pending: false, failed: true } : m)));
      toast(errMsg(e), 'error');
    }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); const t = text.trim(); if (!t) return; setEmojiOpen(false); setCite(null); if (editing) { if (t === editing.body) stopEdit(); else edit.mutate({ id: editing.id as number, body: t }); return; } setText(''); const r = replyTo; setReplyTo(null); send(t, null, uid(), false, r); };
  // Citer un membre du groupe : « @ » propose les noms
  const group = conv.kind === 'group';
  const names: string[] = group ? conv.members.map((m: any) => `${m.first_name} ${m.last_name}`) : [];
  const choices = cite ? [...('tous'.startsWith(cite.query) ? ['tous'] : []), ...conv.members.filter((m: any) => m.id !== myId && (`${m.first_name} ${m.last_name}`.toLowerCase().startsWith(cite.query) || m.last_name.toLowerCase().startsWith(cite.query))).map((m: any) => `${m.first_name} ${m.last_name}`)].slice(0, 6) : [];
  const pickName = (name: string) => {
    const el = inputRef.current; const end = el?.selectionStart ?? text.length;
    const before = `${text.slice(0, cite!.start)}@${name} `;
    setText(before + text.slice(end)); setCite(null);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
  };
  const startEdit = (m: Msg) => { setMenu(null); setReplyTo(null); setEditing(m); setText(m.body ?? ''); inputRef.current?.focus(); };
  const stopEdit = () => { setEditing(null); setText(''); };
  const onType = (v: string) => {
    setText(v);
    if (group) { const q = mentionQuery(v, inputRef.current?.selectionStart ?? v.length); setCite(q ? { ...q, at: 0 } : null); }
    if (Date.now() - lastTypingEmit.current > 2000) { lastTypingEmit.current = Date.now(); getSocket()?.emit('typing', { conversationId: conv.id }); }
  };
  async function attach(file: File) {
    try { const up = await api.upload(file, 'chat'); const r = replyTo; setReplyTo(null); await send('', up.id, uid(), false, r); } catch (e) { toast(errMsg(e), 'error'); }
  }
  const voice = useVoiceRecorder(attach, (m) => toast(m, 'error'));

  // Glisser un message vers la droite (doigt ou souris) = y répondre
  const drag = useRef<{ id: number; x: number; y: number; on: boolean; el: HTMLElement; msg: Msg } | null>(null);
  const swiped = useRef(false);
  const endSwipe = (e: PtrEvent<HTMLElement>, cancel: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.on) return;
    const ready = d.el.classList.contains('swipe-ready');
    d.el.classList.remove('dragging', 'swipe-ready');
    d.el.style.setProperty('--swipe', '0px');
    window.setTimeout(() => d.el.classList.remove('swipe-on'), 220);
    swiped.current = true; window.setTimeout(() => { swiped.current = false; }, 0);
    if (ready && !cancel) { setReplyTo(d.msg); navigator.vibrate?.(8); inputRef.current?.focus(); }
  };
  const swipe = (m: Msg) => ({
    onPointerDown: (e: PtrEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button, a, input, textarea, audio')) return;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, el: e.currentTarget, msg: m };
    },
    onPointerMove: (e: PtrEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.on) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return; }   // défilement vertical
        if (dx < 12 || dx < Math.abs(dy)) return;
        d.on = true; d.el.setPointerCapture(e.pointerId); d.el.classList.add('swipe-on', 'dragging');
      }
      d.el.style.setProperty('--swipe', `${Math.min(dx, 90)}px`);
      d.el.classList.toggle('swipe-ready', dx >= SWIPE_REPLY_PX);
    },
    onPointerUp: (e: PtrEvent<HTMLElement>) => endSwipe(e, false),
    onPointerCancel: (e: PtrEvent<HTMLElement>) => endSwipe(e, true),
  });
  const fail = (e: unknown) => toast(errMsg(e), 'error');
  const edit = useMutation({ mutationFn: (r: { id: number; body: string }) => api.patch(`/chat/messages/${r.id}`, { body: r.body }), onSuccess: (m) => { replace(m); stopEdit(); qc.invalidateQueries({ queryKey: ['conversations'] }); }, onError: fail });
  const pin = useMutation({ mutationFn: (r: { id: number; pinned: boolean }) => api.put(`/chat/messages/${r.id}/pin`, { pinned: r.pinned }), onSuccess: (r) => { setPins(r.pins); setPinAt(0); setMenu(null); }, onError: fail });
  const star = useMutation({ mutationFn: (r: { id: number; starred: boolean }) => api.put(`/chat/messages/${r.id}/star`, { starred: r.starred }), onSuccess: (_r, v) => { setStars((s) => { const n = new Set(s); if (v.starred) n.add(v.id); else n.delete(v.id); return n; }); setMenu(null); }, onError: fail });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/chat/messages/${id}`) });
  const react = useMutation({
    mutationFn: (r: { id: number; emoji: string }) => api.put(`/chat/messages/${r.id}/reaction`, { emoji: r.emoji }),
    onSuccess: (res, r) => setMsgs((cur) => cur.map((m) => (m.id === r.id ? { ...m, reactions: res.reactions } : m))),
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const report = useMutation({ mutationFn: (r: { m: Msg; reason: string }) => api.post(`/chat/messages/${r.m.id}/report`, { reason: r.reason }), onSuccess: () => { toast('Message signalé aux modérateurs', 'success'); setReporting(null); } });

  const busy = call.phase !== 'idle' || gcall.phase !== 'idle';
  const room = gcall.rooms[conv.id];
  const shownPin = pins[pinAt % Math.max(1, pins.length)];
  const others = conv.members.filter((m: any) => m.id !== myId);
  const minOf = (map: Record<number, number>) => others.length ? Math.min(...others.map((o: any) => map[o.id] ?? 0)) : 0;
  const otherRead = minOf(reads);
  const otherDelivered = Math.max(minOf(delivered), otherRead);
  const nameOf = (id: number) => { if (id === myId) return 'Vous'; const p = conv.members.find((x: any) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : 'Ancien membre'; };
  const typist = typingUser ? conv.members.find((m: any) => m.id === typingUser) : null;

  // Séparateurs de jour et regroupement des bulles consécutives d'une même personne
  const rows = useMemo(() => msgs.map((m, i) => {
    const prev = msgs[i - 1];
    const newDay = !prev || new Date(m.created_at).toDateString() !== new Date(prev.created_at).toDateString();
    return { m, newDay, cont: !newDay && prev?.sender_id === m.sender_id };
  }), [msgs]);

  const status = typist ? (conv.kind === 'group' ? `${typist.first_name} écrit…` : 'écrit…') : conv.kind === 'group' ? conv.members.map((m: any) => m.id === myId ? 'Vous' : m.first_name).join(', ') : others[0]?.online ? 'en ligne' : '';

  return (
    <>
      <header className="chat-head">
        <Button variant="ghost" size="sm" icon className="chat-back" onClick={onBack} aria-label="Retour"><I.chevL /></Button>
        <ConvAvatar conv={conv} open />
        <button className="grow chat-head-title" onClick={() => setInfo(true)}>
          <strong>{conv.display_title}</strong>
          <span className={`small ${typist ? 'chat-typing-text' : others[0]?.online && conv.kind === 'direct' ? 'chat-online-text' : 'muted'}`}>{status}{conv.context_entity === 'lost_item' && <> · <Badge kind="accent">À propos d’un objet perdu</Badge></>}</span>
        </button>
        {conv.kind === 'direct' && others[0] && callsSupported() && <>
          <button className="chat-round" aria-label={`Appel vocal avec ${conv.display_title}`} title="Appel vocal" disabled={busy} onClick={() => startCall(conv.id, conv.display_title, false)}><I.phone size={17} /></button>
          <button className="chat-round" aria-label={`Appel vidéo avec ${conv.display_title}`} title="Appel vidéo" disabled={busy} onClick={() => startCall(conv.id, conv.display_title, true)}><I.video size={17} /></button>
        </>}
        {group && callsSupported() && <>
          <button className="chat-round" aria-label={`Appel vocal de groupe : ${conv.display_title}`} title="Appel vocal de groupe" disabled={busy} onClick={() => void joinGroupCall(conv.id, conv.display_title, false)}><I.phone size={17} /></button>
          <button className="chat-round" aria-label={`Appel vidéo de groupe : ${conv.display_title}`} title="Appel vidéo de groupe" disabled={busy} onClick={() => void joinGroupCall(conv.id, conv.display_title, true)}><I.video size={17} /></button>
        </>}
        <button className="chat-round" aria-label="Chercher dans la discussion" title="Chercher" aria-pressed={finding} onClick={() => setFinding(!finding)}><I.search size={17} /></button>
        <button className="chat-round" aria-label="Informations sur la discussion" onClick={() => setInfo(true)}><I.users size={17} /></button>
      </header>
      {finding && <SearchPanel convId={conv.id} nameOf={nameOf} onJump={(id) => { if (matchMedia('(max-width: 800px)').matches) setFinding(false); void jump(id); }} onClose={() => setFinding(false)} />}
      {room && gcall.conversationId !== conv.id && <div className="chat-bar is-call" role="status"><I.phone size={16} /><span className="grow">Appel en cours · {room.members.map((m) => m.name.split(' ')[0]).join(', ')}</span><Button variant="primary" size="sm" disabled={busy} onClick={() => void joinGroupCall(conv.id, conv.display_title, room.video)}>Rejoindre</Button></div>}
      {shownPin && <button className="chat-bar" aria-label={`Message épinglé : ${shortBody(shownPin)}`} onClick={() => { void jump(shownPin.id); setPinAt((n) => (n + 1) % pins.length); }}><I.thumbtack size={16} /><span className="grow"><b>Épinglé{pins.length > 1 ? ` ${(pinAt % pins.length) + 1} sur ${pins.length}` : ''}</b> {shortBody(shownPin)}</span></button>}
      <div ref={boxRef} className="chat-messages chat-wall" onClick={() => picker !== null && setPicker(null)}>
        {older && <div className="day-sep"><button className="btn btn-secondary btn-sm" onClick={() => void loadOlder()}>Voir les messages plus anciens</button></div>}
        {load.isLoading && <ListSkeleton rows={4} />}
        {load.error && <ErrorBox error={load.error} retry={() => load.refetch()} />}
        {rows.map(({ m, newDay, cont }) => {
          const mine = m.sender_id === myId;
          const numeric = typeof m.id === 'number';
          const reactions = groupReactions(m.reactions, myId);
          const myReaction = m.reactions?.find((r) => r.user_id === myId)?.emoji;
          return (
            <div key={m.client_id ?? m.id}>
              {newDay && <div className="day-sep"><span>{dayLabel(m.created_at)}</span></div>}
              <div data-mid={m.id} className={`msg ${flash === m.id ? 'flash' : ''} ${!mine && m.mentions?.includes(myId) ? 'cites-me' : ''} ${mine ? 'mine' : ''} ${cont ? 'cont' : ''} ${reactions.length ? 'has-reactions' : ''} ${sel === m.id ? 'selected' : ''}`} {...(numeric && !m.deleted_at ? swipe(m) : {})}>
                {numeric && !m.deleted_at && <span className="swipe-hint" aria-hidden="true"><I.reply size={16} /></span>}
                <div className={`bubble ${m.pending ? 'pending' : ''} ${m.failed ? 'failed' : ''}`} onClick={() => { if (!swiped.current) setSel(sel === m.id ? null : m.id); }}>
                  {!mine && !cont && conv.kind === 'group' && <button type="button" className="bubble-author" aria-haspopup="dialog" style={{ color: nameColor(m.sender_id) }} onClick={() => { const p = conv.members.find((x: any) => x.id === m.sender_id); if (p) openPerson(p); }}>{nameOf(m.sender_id)}</button>}
                  {m.deleted_at ? <em className="bubble-deleted">🚫 Message supprimé</em> : <>
                    {m.forwarded && <small className="bubble-fwd"><I.forward size={12} /> Transféré</small>}
                    {m.status_reply && <div className="bubble-quote status"><b>{m.status_reply.expired ? 'Statut expiré' : mine ? `Statut de ${others[0]?.first_name ?? 'votre contact'}` : 'Votre statut'}</b><span>{m.status_reply.preview}</span></div>}
                    {m.reply_to && <div className="bubble-quote"><b>{nameOf(m.reply_to.sender_id)}</b><span>{m.reply_to.deleted ? 'Message supprimé' : m.reply_to.body ?? (m.reply_to.voice ? '🎤 Message vocal' : m.reply_to.has_file ? '📎 Pièce jointe' : '')}</span></div>}
                    {m.file_id && (isVoice(m.file_mime) ? <VoicePlayer fileId={m.file_id} name={m.file_name} /> : m.file_mime?.startsWith('image/') ? <img src={fileUrl(m.file_id, true)} alt={m.file_name} className="bubble-img" /> : <a href={fileUrl(m.file_id)} className="bubble-file"><span className="bubble-file-ico">{(m.file_name?.split('.').pop() ?? '').slice(0, 4).toUpperCase() || <I.file size={16} />}</span><span><strong>{m.file_name}</strong><small>{fmtSize(m.file_size)}</small></span></a>)}
                    {m.poll && numeric ? <PollCard id={m.id as number} poll={m.poll} mine={mine} nameOf={nameOf} disabled={conv.blocked} onChange={replace} /> : m.body && <RichText text={m.body} names={names} />}
                    {m.preview && <LinkCard p={m.preview} />}</>}
                  <span className="bubble-meta">{numeric && stars.has(m.id as number) && !m.deleted_at && <span role="img" aria-label="Favori"><I.star size={12} /></span>}{m.edited_at && !m.deleted_at && 'modifié · '}{fmtTime(m.created_at)}{mine && !m.deleted_at && <Ticks state={tickFor(m, otherDelivered, otherRead)} />}</span>
                  {reactions.length > 0 && <span className="bubble-reactions">{reactions.map((r) => <button key={r.emoji} className={r.mine ? 'mine' : ''} aria-label={`${r.emoji} ${r.count}${r.mine ? ', dont vous' : ''}`} onClick={() => numeric && react.mutate({ id: m.id as number, emoji: r.emoji })}>{r.emoji}{r.count > 1 && ` ${r.count}`}</button>)}</span>}
                </div>
                {m.failed && <div className="small msg-failed">Non envoyé · <button className="link-btn" onClick={() => send(m.body ?? '', m.file_id, m.client_id, true)}>Réessayer</button></div>}
                {numeric && !m.deleted_at && (
                  <div className="msg-tools">
                    <button aria-label="Réagir" title="Réagir" onClick={(e) => { e.stopPropagation(); setPicker(picker === m.id ? null : (m.id as number)); }}><I.smile size={16} /></button>
                    <button aria-label="Répondre" title="Répondre" onClick={() => { setReplyTo(m); inputRef.current?.focus(); }}><I.reply size={16} /></button>
                    {mine ? <button aria-label="Supprimer" title="Supprimer" onClick={() => confirm('Supprimer ce message pour tout le monde ?') && del.mutate(m.id as number)}><I.trash size={15} /></button>
                      : <button aria-label="Signaler" title="Signaler" onClick={() => setReporting(m)}><I.alert size={15} /></button>}
                    <button aria-label="Plus d’actions" title="Plus d’actions" aria-expanded={menu === m.id} onClick={() => setMenu(menu === m.id ? null : (m.id as number))}><I.dots size={16} /></button>
                  </div>)}
                {menu === m.id && !m.deleted_at && (
                  <div className="msg-menu" role="group" aria-label="Actions sur le message">
                    {mine && m.body && !m.file_id && !m.forwarded && !m.poll && !m.client_id.startsWith('call-') && !conv.blocked && Date.now() - Date.parse(m.created_at) < EDIT_MS && <button onClick={() => startEdit(m)}><I.edit size={15} /> Modifier</button>}
                    {!m.poll && !m.client_id.startsWith('call-') && <button onClick={() => { setMenu(null); setForwarding(m.id as number); }}><I.forward size={15} /> Transférer</button>}
                    {!conv.blocked && <button onClick={() => pin.mutate({ id: m.id as number, pinned: !pins.some((p) => p.id === m.id) })}><I.thumbtack size={15} /> {pins.some((p) => p.id === m.id) ? 'Désépingler' : 'Épingler'}</button>}
                    <button onClick={() => star.mutate({ id: m.id as number, starred: !stars.has(m.id as number) })}><I.star size={15} /> {stars.has(m.id as number) ? 'Retirer des favoris' : 'Ajouter aux favoris'}</button>
                  </div>)}
                {picker === m.id && (
                  <div className="reaction-picker" role="group" aria-label="Choisir une réaction">
                    {REACTIONS.map((e) => <button key={e} className={myReaction === e ? 'on' : ''} aria-label={`Réagir ${e}`} onClick={() => { react.mutate({ id: m.id as number, emoji: e }); setPicker(null); }}>{e}</button>)}
                  </div>)}
              </div>
            </div>);
        })}
        {typist && <div className="msg"><div className="bubble typing-bubble" aria-label={`${typist.first_name} écrit`}><i /><i /><i /></div></div>}
        {!load.isLoading && msgs.length === 0 && <div className="day-sep"><span>Aucun message. Dites bonjour 👋</span></div>}
        <div ref={endRef} />
      </div>
      {conv.blocked ? <div className="alert warning" style={{ margin: 12 }}>Cette conversation est bloquée.</div> : (
        <div className="chat-compose-wrap">
          {choices.length > 0 && <div className="cite-list" role="listbox" aria-label="Citer un membre">{choices.map((n, i) => <button key={n} type="button" role="option" aria-selected={i === cite!.at} onMouseDown={(e) => e.preventDefault()} onClick={() => pickName(n)}>@{n}{n === 'tous' && <small className="muted"> · prévient tout le groupe</small>}</button>)}</div>}
          {editing && <div className="chat-replying"><div><b>Modifier le message</b><span>{editing.body}</span></div><button className="chat-round ghost" aria-label="Annuler la modification" onClick={stopEdit}><I.x size={16} /></button></div>}
          {moreOpen && <div className="chat-more">{group && <button type="button" onClick={() => { setMoreOpen(false); setPanel('poll'); }}><I.poll size={17} /> Sondage</button>}<button type="button" onClick={() => { setMoreOpen(false); setPanel('schedule'); }}><I.clock size={17} /> Programmer un message</button></div>}
          {replyTo && <div className="chat-replying"><div><b>{nameOf(replyTo.sender_id)}</b><span>{replyTo.body ?? (isVoice(replyTo.file_mime) ? '🎤 Message vocal' : replyTo.file_id ? '📎 Pièce jointe' : '')}</span></div><button className="chat-round ghost" aria-label="Annuler la réponse" onClick={() => setReplyTo(null)}><I.x size={16} /></button></div>}
          {emojiOpen && <EmojiPicker onPick={(e) => { setText((t) => t + e); inputRef.current?.focus(); }} />}
          {voice.recording ? (
            <div className="chat-compose chat-recording" role="group" aria-label="Enregistrement d’un message vocal">
              <button type="button" className="chat-round ghost" aria-label="Annuler l’enregistrement" onClick={() => voice.stop(false)}><I.trash size={18} /></button>
              <span className="rec-dot" aria-hidden="true" />
              <strong className="rec-time" role="timer" aria-label={`Durée ${fmtClock(voice.seconds)}`}>{fmtClock(voice.seconds)}</strong>
              <span className="grow muted small">Enregistrement… parlez maintenant</span>
              <button type="button" className="chat-send" aria-label="Envoyer le message vocal" onClick={() => voice.stop(true)}><I.send size={18} /></button>
            </div>
          ) : (
          <form className="chat-compose" onSubmit={submit}>
            <button type="button" className="chat-round ghost" aria-label="Plus d’options" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}><I.plus size={19} /></button>
            <button type="button" className="chat-round ghost" aria-label="Émojis" aria-pressed={emojiOpen} onClick={() => setEmojiOpen(!emojiOpen)}><I.smile size={19} /></button>
            <label className="chat-round ghost" aria-label="Joindre un fichier" style={{ cursor: 'pointer' }}><I.paperclip size={18} /><input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} /></label>
            {voiceSupported() && <button type="button" className="chat-round ghost" aria-label="Enregistrer un message vocal" title="Message vocal" onClick={() => voice.start()}><I.mic size={19} /></button>}
            <textarea ref={inputRef} className="chat-input" rows={1} aria-label="Votre message" placeholder="Écrire un message…" value={text} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => {
              if (choices.length && cite) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setCite({ ...cite, at: (cite.at + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length }); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickName(choices[Math.min(cite.at, choices.length - 1)]); return; }
                if (e.key === 'Escape') { setCite(null); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(e as any); }
              if (e.key === 'Escape') { setReplyTo(null); if (editing) stopEdit(); }
            }} />
            <button type="submit" className="chat-send" aria-label={editing ? 'Enregistrer la modification' : 'Envoyer'} disabled={!text.trim() || edit.isPending}><I.send size={18} /></button>
          </form>)}
        </div>)}
      {forwarding && <ForwardModal messageId={forwarding} onClose={() => setForwarding(null)} />}
      {panel === 'poll' && <PollModal convId={conv.id} onClose={() => setPanel(null)} />}
      {panel === 'schedule' && <ScheduleModal convId={conv.id} text={editing ? '' : text} onClose={() => setPanel(null)} onDone={() => { if (!editing) setText(''); }} />}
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
        {conv.members.map((m: any) => <div key={m.id} className="row"><PersonAvatar person={m} /><span className="grow">{m.first_name} {m.last_name}{m.id === me!.user.id && ' (vous)'}</span>{m.online && <Badge kind="success" dot>En ligne</Badge>}</div>)}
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
