import { useSyncExternalStore, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Avatar, Button, ErrorBox, Modal, Skeleton, errMsg, useToast } from './ui';
import { I } from './icons';

/** Ce qu'on connaît déjà de la personne là où sa photo est affichée ; le reste est demandé au serveur, qui applique ses choix de visibilité. */
export interface PersonRef { id: number; first_name: string; last_name: string; avatar_file_id?: number | null }

let shown: PersonRef | null = null;
const subs = new Set<() => void>();
const put = (p: PersonRef | null) => { shown = p; subs.forEach((f) => f()); };
export const openPerson = (p: PersonRef) => put({ id: p.id, first_name: p.first_name, last_name: p.last_name, avatar_file_id: p.avatar_file_id });
const closePerson = () => put(null);

/** Photo de profil cliquable : ouvre la fiche de la personne. */
export function PersonAvatar({ person: p, size, children, className = '' }: { person: PersonRef; size?: 'sm' | 'lg'; children?: ReactNode; className?: string }) {
  return (
    <button type="button" className={`avatar-btn ${className}`} aria-haspopup="dialog" onClick={() => openPerson(p)}>
      <span className="sr-only">{`Voir la photo et le profil de ${p.first_name} ${p.last_name}`}</span>
      {children ?? <Avatar first={p.first_name} last={p.last_name} fileId={p.avatar_file_id} size={size} />}
    </button>
  );
}

/** Photo en grand, par-dessus tout le reste. */
export function PhotoModal({ fileId, name, onClose }: { fileId: number; name: string; onClose: () => void }) {
  return createPortal(<Modal title={name} wide onClose={onClose}><img className="person-photo-full" src={`/api/files/${fileId}/preview`} alt={name} /></Modal>, document.body);
}

/** Affichée une seule fois, dans la coque de l'application. */
export function PersonLayer() {
  const p = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => shown, () => shown);
  return p ? createPortal(<PersonCard key={p.id} person={p} />, document.body) : null;
}

function PersonCard({ person }: { person: PersonRef }) {
  const { me, can } = useAuth();
  const nav = useNavigate(); const toast = useToast();
  const [zoom, setZoom] = useState(false);
  const q = useQuery({ queryKey: ['person', String(person.id)], queryFn: () => api.get(`/social/people/${person.id}`), retry: false, enabled: can('social.use') });
  const write = useMutation({ mutationFn: () => api.post('/chat/conversations', { kind: 'direct', user_id: person.id }), onSuccess: (r: any) => { closePerson(); nav(`/chat/${r.id}`); }, onError: (e) => toast(errMsg(e), 'error') });
  const p = q.data ?? person;
  const name = `${p.first_name} ${p.last_name}`;
  const mine = person.id === me!.user.id;
  const hidden = !can('social.use') || (q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403));
  return (
    <>
      <Modal title={name} onClose={closePerson} footer={mine ? <Link to="/profil" className="btn btn-primary" onClick={closePerson}><I.edit size={16} /> Modifier mon profil</Link> : <>
        {q.data && <Link to={`/communaute/profil/${person.id}`} className="btn btn-secondary" onClick={closePerson}>Profil complet</Link>}
        {can('chat.use') && <Button variant="primary" loading={write.isPending} onClick={() => write.mutate()}><I.chat size={16} /> Écrire</Button>}
      </>}>
        <div className="person-pop">
          {p.avatar_file_id ? <button type="button" className="person-photo" onClick={() => setZoom(true)} aria-label="Agrandir la photo"><img src={`/api/files/${p.avatar_file_id}/preview`} alt={name} /></button>
            : <div className="person-photo is-empty"><span aria-hidden="true">{`${p.first_name?.[0] ?? ''}${p.last_name?.[0] ?? ''}`.toUpperCase()}</span></div>}
          {!p.avatar_file_id && <small className="muted">{mine ? 'Vous n’avez pas encore de photo.' : 'Pas encore de photo.'}</small>}
          {q.isLoading && <Skeleton h={40} />}
          {hidden && <p className="muted small">Le reste de ce profil n’est pas visible pour vous.</p>}
          {q.error && !hidden && <ErrorBox error={q.error} retry={() => q.refetch()} />}
          {q.data && <>
            <div className="muted">{q.data.program_name ? `${q.data.level_code ?? ''} ${q.data.program_name}`.trim() : q.data.role_name}</div>
            {q.data.headline && <strong>{q.data.headline}</strong>}
            {q.data.bio && <p className="person-bio">{q.data.bio}</p>}
            {q.data.skills.length > 0 && <ul className="skill-list" aria-label="Compétences">{q.data.skills.map((s: string) => <li key={s} className="skill-chip">{s}</li>)}</ul>}
          </>}
        </div>
      </Modal>
      {zoom && p.avatar_file_id && <PhotoModal fileId={p.avatar_file_id} name={name} onClose={() => setZoom(false)} />}
    </>
  );
}
