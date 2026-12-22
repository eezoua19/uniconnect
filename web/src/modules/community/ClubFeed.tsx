import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, fileUrl, qs, relative } from '../../lib/api';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar, PhotoModal } from '../../components/Person';

// Fil d'un club : les membres publient du texte et des photos, tout le campus peut lire.

type Post = {
  id: number; user_id: number; body: string; created_at: string; first_name: string; last_name: string; avatar_file_id: number | null;
  author_role: 'lead' | 'member' | null; photos: number[]; mine: boolean; can_delete: boolean;
};

const MAX_PHOTOS = 4;   // même plafond côté serveur (modules/social.ts)

export function ClubFeed({ clubId, member }: { clubId: number; member: boolean }) {
  const [params, setParams] = useSearchParams();
  const only = params.get('publication');   // lien d'une notification ou d'un signalement : une seule publication
  const q = useInfiniteQuery({
    queryKey: ['club-posts', clubId, only], initialPageParam: 0,
    queryFn: ({ pageParam }): Promise<{ items: Post[]; more: boolean }> => api.get(`/social/clubs/${clubId}/posts${qs({ before: pageParam || '', post: only })}`),
    getNextPageParam: (last) => (last.more ? last.items.at(-1)!.id : undefined),
  });
  const posts = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="stack" style={{ ['--gap' as any]: '16px' }}>
      {only ? <div><Button size="sm" onClick={() => setParams({}, { replace: true })}><I.chevL size={14} /> Voir tout le fil du club</Button></div>
        : member ? <Composer clubId={clubId} /> : <p className="small muted" style={{ margin: 0 }}>Rejoins le club pour publier dans son fil.</p>}
      {q.isLoading ? <ListSkeleton rows={3} /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !posts.length
        ? <Empty title={only ? 'Cette publication n’est plus disponible' : 'Aucune publication pour l’instant'} icon={<I.picture size={36} />}>{only ? 'Elle a peut-être été supprimée.' : member ? 'Raconte la dernière rencontre ou annonce la prochaine.' : 'Les nouvelles du club apparaîtront ici.'}</Empty>
        : <ul className="club-posts">{posts.map((p) => <PostCard key={p.id} post={p} />)}</ul>}
      {q.hasNextPage && <div><Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Voir les publications plus anciennes</Button></div>}
    </div>
  );
}

function Composer({ clubId }: { clubId: number }) {
  const qc = useQueryClient(); const toast = useToast();
  const [body, setBody] = useState('');
  const [picks, setPicks] = useState<{ file: File; url: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  // Les aperçus occupent la mémoire du navigateur : libérés quand on quitte la page
  const live = useRef(picks);
  useEffect(() => { live.current = picks; }, [picks]);
  useEffect(() => () => live.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const drop = (url: string) => { URL.revokeObjectURL(url); setPicks((l) => l.filter((p) => p.url !== url)); };
  function add(files: File[]) {
    const room = MAX_PHOTOS - picks.length;
    if (files.length > room) toast(`${MAX_PHOTOS} photos au maximum par publication`, 'error');
    setPicks([...picks, ...files.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }
  const publish = useMutation({
    mutationFn: async () => {
      const photos: number[] = [];
      for (const p of picks) photos.push((await api.upload(p.file, 'club')).id);
      return api.post(`/social/clubs/${clubId}/posts`, { body: body.trim(), photos });
    },
    onSuccess: () => {
      toast('Publication envoyée', 'success');
      picks.forEach((p) => URL.revokeObjectURL(p.url)); setPicks([]); setBody('');
      qc.invalidateQueries({ queryKey: ['club-posts', clubId] });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <section className="card stack club-compose">
      <Field label="Publier dans le club">{(id) => <textarea id={id} className="textarea" placeholder="Une nouvelle, un compte rendu, une date à retenir…" value={body} maxLength={3000} disabled={publish.isPending} onChange={(e) => setBody(e.target.value)} />}</Field>
      {picks.length > 0 && <ul className="club-picks" aria-label="Photos à publier">{picks.map((p, i) => (
        <li key={p.url}><img src={p.url} alt={`Aperçu ${i + 1}`} /><button type="button" aria-label={`Retirer la photo ${i + 1}`} disabled={publish.isPending} onClick={() => drop(p.url)}><I.x size={14} /></button></li>))}</ul>}
      <div className="row wrap spread">
        <Button disabled={publish.isPending || picks.length >= MAX_PHOTOS} onClick={() => input.current?.click()}><I.camera size={16} /> Ajouter des photos</Button>
        <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" aria-label="Photos de la publication" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <Button variant="primary" loading={publish.isPending} disabled={!body.trim() && !picks.length} onClick={() => publish.mutate()}><I.send size={16} /> Publier</Button>
      </div>
    </section>
  );
}

function PostCard({ post: p }: { post: Post }) {
  const qc = useQueryClient(); const toast = useToast();
  const [photo, setPhoto] = useState<number | null>(null);
  const [reporting, setReporting] = useState(false); const [reason, setReason] = useState('');
  const name = `${p.first_name} ${p.last_name}`;
  const remove = useMutation({ mutationFn: () => api.del(`/social/club-posts/${p.id}`), onSuccess: () => { toast('Publication supprimée', 'success'); qc.invalidateQueries({ queryKey: ['club-posts'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  const report = useMutation({ mutationFn: () => api.post(`/social/club-posts/${p.id}/report`, { reason }), onSuccess: () => { toast('Signalement envoyé', 'success'); setReporting(false); setReason(''); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <li><article className="card" aria-label={`Publication de ${name}`}>
      <div className="row">
        <PersonAvatar person={{ ...p, id: p.user_id }} size="sm" />
        <div className="grow">
          <div className="row wrap" style={{ ['--gap' as any]: '6px' }}><Link to={`/communaute/profil/${p.user_id}`}><strong>{name}</strong></Link>{p.author_role === 'lead' && <Badge kind="accent">Responsable</Badge>}</div>
          <div className="small muted">{relative(p.created_at)}</div>
        </div>
        {!p.mine && <Button size="sm" variant="ghost" onClick={() => setReporting(true)}>Signaler</Button>}
        {p.can_delete && <Button size="sm" variant="ghost" icon aria-label={`Supprimer la publication de ${name}`} title="Supprimer" loading={remove.isPending} onClick={() => { if (window.confirm('Supprimer cette publication et ses photos ?')) remove.mutate(); }}><I.trash size={16} /></Button>}
      </div>
      {p.body && <p className="club-post-body">{p.body}</p>}
      {p.photos.length > 0 && <div className="club-photos" data-n={p.photos.length}>{p.photos.map((f, i) => (
        <button key={f} type="button" aria-label={`Agrandir la photo ${i + 1} de ${name}`} onClick={() => setPhoto(f)}><img src={fileUrl(f, true)} alt="" loading="lazy" /></button>))}</div>}
      {photo && <PhotoModal fileId={photo} name={`Photo de ${name}`} onClose={() => setPhoto(null)} />}
      {reporting && <Modal title="Signaler cette publication" onClose={() => setReporting(false)} footer={<><Button variant="ghost" onClick={() => setReporting(false)}>Annuler</Button><Button variant="primary" loading={report.isPending} disabled={reason.trim().length < 5} onClick={() => report.mutate()}>Envoyer</Button></>}>
        <Field label="Motif">{(id) => <textarea id={id} className="textarea" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></Modal>}
    </article></li>
  );
}
