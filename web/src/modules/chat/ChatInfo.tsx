import { useRef, useState } from 'react';
import { viewClick } from '../../components/fileStore';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fileUrl, fmtSize } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar, Badge, Button, Empty, ErrorBox, ListSkeleton, Modal, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar } from '../../components/Person';
import { listStamp, richParts } from './chatUtils';

type Tab = 'infos' | 'photos' | 'documents' | 'links';
interface SharedItem { id: number; sender_id: number; created_at: string; body: string | null; file_id: number | null; file_name: string | null; file_size: number | null }

/** Photo de groupe : carré de 512 pixels, affiché en tout petit dans les listes ; inutile d'envoyer (et de recharger) la photo d'origine. */
async function squarePhoto(file: File) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height), out = Math.min(512, side);
  const c = document.createElement('canvas'); c.width = c.height = out;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out, out);
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, out, out);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('image');
  return new File([blob], 'groupe.jpg', { type: 'image/jpeg' });
}

/** Informations d'une discussion : membres (et leur gestion dans un groupe), photos, documents et liens déjà partagés. */
export function ConversationInfo({ conv, nameOf, onJump, onClose }: { conv: any; nameOf: (id: number) => string; onJump: (id: number) => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('infos');
  const group = conv.kind === 'group';
  return (
    <Modal title={group ? conv.title : 'Conversation privée'} onClose={onClose}>
      <div className="stack">
        <Tabs<Tab> value={tab} onChange={setTab} items={[{ id: 'infos', label: group ? 'Membres' : 'Infos' }, { id: 'photos', label: 'Photos' }, { id: 'documents', label: 'Documents' }, { id: 'links', label: 'Liens' }]} />
        {tab === 'infos' ? (group ? <GroupPanel conv={conv} /> : <DirectPanel conv={conv} onClose={onClose} />)
          : <SharedPanel key={tab} convId={conv.id} kind={tab} nameOf={nameOf} onJump={onJump} />}
      </div>
    </Modal>
  );
}

function DirectPanel({ conv, onClose }: { conv: any; onClose: () => void }) {
  const { me } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const other = conv.members.find((m: any) => m.id !== me!.user.id);
  const block = useMutation({ mutationFn: (blocked: boolean) => api.put(`/chat/blocks/${other.id}`, { blocked }), onSuccess: () => { toast(conv.blocked ? 'Utilisateur débloqué' : 'Utilisateur bloqué', 'success'); qc.invalidateQueries({ queryKey: ['conversations'] }); onClose(); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <>
      {conv.members.map((m: any) => <div key={m.id} className="row"><PersonAvatar person={m} /><span className="grow">{m.first_name} {m.last_name}{m.id === me!.user.id && ' (vous)'}</span>{m.online && <Badge kind="success" dot>En ligne</Badge>}</div>)}
      {other && <><hr style={{ margin: '4px 0' }} /><Button variant={conv.blocked ? 'secondary' : 'danger'} onClick={() => block.mutate(!conv.blocked)}>{conv.blocked ? 'Débloquer' : `Bloquer ${other.first_name}`}</Button></>}
    </>
  );
}

function GroupPanel({ conv }: { conv: any }) {
  const { me } = useAuth();
  const myId = me!.user.id;
  const qc = useQueryClient(); const toast = useToast(); const nav = useNavigate();
  const [title, setTitle] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const manager = conv.members.some((m: any) => m.id === myId && m.role !== 'member');
  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<any>; done?: string }) => run(),
    onSuccess: (_r, v) => { if (v.done) toast(v.done, 'success'); setOpen(null); qc.invalidateQueries({ queryKey: ['conversations'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const url = `/chat/conversations/${conv.id}`;
  const photo = (f: File) => act.mutate({ done: 'Photo du groupe changée', run: async () => {
    const small = await squarePhoto(f).catch(() => { throw new Error('Cette image n’a pas pu être ouverte. Choisissez une image PNG, JPEG ou WebP.'); });
    return api.patch(url, { avatar_file_id: (await api.upload(small, 'chat')).id });
  } });
  return (
    <>
      <div className="row group-top">
        <GroupAvatar conv={conv} />
        {title === null ? <strong className="grow group-title">{conv.title}</strong> : (
          <form className="row grow" onSubmit={(e) => { e.preventDefault(); act.mutate({ done: 'Nom du groupe changé', run: () => api.patch(url, { title }).then(() => setTitle(null)) }); }}>
            <input className="input grow" aria-label="Nom du groupe" maxLength={80} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
            <Button type="submit" variant="primary" size="sm" disabled={title.trim().length < 2} loading={act.isPending}>Enregistrer</Button>
          </form>)}
      </div>
      {manager && <div className="row wrap" style={{ gap: 8 }}>
        {title === null && <Button size="sm" onClick={() => setTitle(conv.title)}><I.edit size={15} /> Renommer</Button>}
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" hidden data-testid="group-photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) photo(f); }} />
        <Button size="sm" loading={act.isPending} onClick={() => pick.current?.click()}><I.picture size={15} /> {conv.avatar_file_id ? 'Changer la photo' : 'Ajouter une photo'}</Button>
        {conv.avatar_file_id && <Button size="sm" onClick={() => act.mutate({ done: 'Photo retirée', run: () => api.patch(url, { avatar_file_id: null }) })}>Retirer la photo</Button>}
        <Button size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}><I.plus size={15} /> Ajouter des membres</Button>
      </div>}
      {adding && manager && <AddMembers conv={conv} busy={act.isPending} onAdd={(u) => act.mutate({ done: `${u.first_name} ${u.last_name} fait partie du groupe`, run: () => api.post(`${url}/members`, { user_ids: [u.id] }) })} />}
      <div className="small muted">{conv.members.length} membre{conv.members.length > 1 ? 's' : ''}</div>
      {conv.members.map((m: any) => {
        const name = `${m.first_name} ${m.last_name}`;
        return (
          <div key={m.id}>
            <div className="row">
              <PersonAvatar person={m} />
              <span className="grow" style={{ minWidth: 0 }}>{name}{m.id === myId && ' (vous)'}</span>
              {m.online && <Badge kind="success" dot>En ligne</Badge>}
              {m.role !== 'member' && <Badge kind="accent">{m.role === 'owner' ? 'Créateur' : 'Responsable'}</Badge>}
              {manager && m.id !== myId && m.role !== 'owner' && <button className="chat-round ghost" aria-label={`Gérer ${name}`} aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}><I.dots size={17} /></button>}
            </div>
            {open === m.id && (
              <div className="msg-menu" role="group" aria-label={`Actions sur ${name}`}>
                <button disabled={act.isPending} onClick={() => act.mutate({ run: () => api.put(`${url}/members/${m.id}/admin`, { admin: m.role !== 'admin' }) })}><I.shield size={15} /> {m.role === 'admin' ? 'Retirer le rôle de responsable' : 'Nommer responsable'}</button>
                <button disabled={act.isPending} onClick={() => confirm(`Retirer ${name} du groupe ?`) && act.mutate({ done: `${name} ne fait plus partie du groupe`, run: () => api.del(`${url}/members/${m.id}`) })}><I.x size={15} /> Retirer du groupe</button>
              </div>)}
          </div>);
      })}
      <hr style={{ margin: '4px 0' }} />
      <Button onClick={() => confirm('Quitter ce groupe ?') && act.mutate({ run: () => api.del(`${url}/members/${myId}`).then(() => nav('/chat')) })}>Quitter le groupe</Button>
    </>
  );
}

function AddMembers({ conv, busy, onAdd }: { conv: any; busy: boolean; onAdd: (u: any) => void }) {
  const [q, setQ] = useState('');
  const users = useQuery({ queryKey: ['chat-users', q], queryFn: () => api.get(`/chat/users?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const list = (users.data ?? []).filter((u: any) => !conv.members.some((m: any) => m.id === u.id));
  return (
    <div className="stack" style={{ ['--gap' as any]: '6px' }}>
      <TextField label="Personne à ajouter" placeholder="Nom ou prénom (2 lettres minimum)" autoFocus value={q} onChange={(e) => setQ(e.target.value)} />
      {list.map((u: any) => <div key={u.id} className="row"><Avatar first={u.first_name} last={u.last_name} fileId={u.avatar_file_id} /><span className="grow" style={{ minWidth: 0 }}>{u.first_name} {u.last_name}<small className="muted"> · {u.role_name}{u.program_code ? ` · ${u.program_code} ${u.level_code}` : ''}</small></span><Button size="sm" disabled={busy} aria-label={`Ajouter ${u.first_name} ${u.last_name}`} onClick={() => onAdd(u)}>Ajouter</Button></div>)}
      {q.trim().length >= 2 && users.data && !list.length && <p className="muted small" style={{ margin: 0 }}>Personne d’autre ne correspond.</p>}
    </div>
  );
}

export function GroupAvatar({ conv, size = '' }: { conv: any; size?: string }) {
  return conv.avatar_file_id ? <span className={`avatar chat-av ${size}`} aria-hidden="true"><img src={fileUrl(conv.avatar_file_id, true)} alt="" /></span>
    : <span className={`avatar chat-av group ${size}`}><I.users size={18} /></span>;
}

const NONE = {
  photos: ['Aucune photo', 'Les photos envoyées dans cette discussion apparaîtront ici.'],
  documents: ['Aucun document', 'Les fichiers envoyés dans cette discussion apparaîtront ici.'],
  links: ['Aucun lien', 'Les liens envoyés dans cette discussion apparaîtront ici.'],
} as const;

function SharedPanel({ convId, kind, nameOf, onJump }: { convId: number; kind: 'photos' | 'documents' | 'links'; nameOf: (id: number) => string; onJump: (id: number) => void }) {
  const [photo, setPhoto] = useState<SharedItem | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['shared', convId, kind], staleTime: 0, initialPageParam: 0,
    queryFn: ({ pageParam }): Promise<{ items: SharedItem[]; more: boolean }> => api.get(`/chat/conversations/${convId}/shared?kind=${kind}${pageParam ? `&before=${pageParam}` : ''}`),
    getNextPageParam: (last) => (last.more ? last.items.at(-1)!.id : undefined),
  });
  if (q.isLoading) return <ListSkeleton rows={3} />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const items = q.data!.pages.flatMap((p) => p.items);
  if (!items.length) return <Empty title={NONE[kind][0]} icon={kind === 'photos' ? <I.picture size={30} /> : kind === 'documents' ? <I.file size={30} /> : <I.link size={30} />}>{NONE[kind][1]}</Empty>;
  const by = (m: SharedItem) => `${nameOf(m.sender_id)} · ${listStamp(m.created_at)}`;
  const see = (m: SharedItem, what: string) => <button className="chat-round ghost" aria-label={`Voir dans la discussion : ${what}`} title="Voir dans la discussion" onClick={() => onJump(m.id)}><I.chat size={16} /></button>;
  return (
    <>
      {kind === 'photos' ? <div className="shared-photos">{items.map((m) => <button key={m.id} onClick={() => setPhoto(m)} aria-label={`Photo de ${by(m)}`}><img src={fileUrl(m.file_id!, true)} alt="" loading="lazy" /></button>)}</div>
        : kind === 'documents' ? items.map((m) => <div key={m.id} className="row shared-row"><a className="grow" href={fileUrl(m.file_id!)} onClick={viewClick({ id: m.file_id!, name: m.file_name ?? 'Fichier', size: m.file_size })}><strong>{m.file_name}</strong><small>{by(m)} · {fmtSize(m.file_size ?? 0)}</small></a>{see(m, m.file_name!)}</div>)
        : items.flatMap((m) => richParts(m.body ?? '', []).filter((p) => p.kind === 'link').map((p, i) => <div key={`${m.id}-${i}`} className="row shared-row"><a className="grow" href={p.text} target="_blank" rel="noopener noreferrer nofollow"><strong>{p.text}</strong><small>{by(m)}</small></a>{see(m, p.text)}</div>))}
      {q.hasNextPage && <Button size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Voir plus</Button>}
      {photo && createPortal(<Modal title={by(photo)} wide onClose={() => setPhoto(null)} footer={<><a className="btn btn-secondary" href={fileUrl(photo.file_id!)}><I.download size={16} /> Télécharger</a><Button variant="primary" onClick={() => onJump(photo.id)}>Voir dans la discussion</Button></>}>
        <img className="person-photo-full" src={fileUrl(photo.file_id!, true)} alt={`Envoyée par ${by(photo)}`} /></Modal>, document.body)}
    </>
  );
}
