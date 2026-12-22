import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtDateTime, qs, relative, safeHref } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar, Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar, PhotoModal } from '../../components/Person';
import { ClubFeed } from './ClubFeed';

// UniCommunauté : annuaire des camarades, clubs et associations, entraide.

export const CLUB_CATEGORIES: Record<string, string> = {
  tech: 'Tech et numérique', culture: 'Culture et arts', sport: 'Sport et bien-être', solidarite: 'Solidarité',
  entrepreneuriat: 'Entrepreneuriat', spiritualite: 'Spiritualité', autre: 'Autre',
};

type Person = { id: number; first_name: string; last_name: string; avatar_file_id: number | null; headline: string | null; skills: string[]; program_code: string | null; level_code: string | null; role_name: string | null };

const cohort = (p: { level_code?: string | null; program_code?: string | null; role_name?: string | null }) =>
  p.program_code ? `${p.level_code ?? ''} ${p.program_code}`.trim() : p.role_name ?? '';

/** Ouvre (ou retrouve) la conversation privée avec une personne, puis y emmène. */
function useWriteTo() {
  const nav = useNavigate(); const toast = useToast();
  return useMutation({
    mutationFn: (userId: number) => api.post('/chat/conversations', { kind: 'direct', user_id: userId }),
    onSuccess: (r: any) => nav(`/chat/${r.id}`),
    onError: (e) => toast(errMsg(e), 'error'),
  });
}

/** Le personnel (enseignants, scolarité, administration) voit un « Annuaire » et un texte au vouvoiement ; les étudiants, des « Camarades ». */
function useIsStudent() { const { me } = useAuth(); return !!me?.roles.includes('student'); }

function SectionTabs() {
  const student = useIsStudent();
  const { pathname } = useLocation(); const nav = useNavigate();
  const tab = pathname.startsWith('/communaute/clubs') ? 'clubs' : pathname.startsWith('/communaute/entraide') ? 'help' : pathname.startsWith('/communaute/fil') ? 'feed' : 'people';
  const to = { feed: '/communaute/fil', people: '/communaute', clubs: '/communaute/clubs', help: '/communaute/entraide' } as const;
  return <Tabs value={tab} onChange={(t) => nav(to[t])}
    items={[{ id: 'feed', label: 'Fil du campus' }, { id: 'people', label: student ? 'Camarades' : 'Annuaire' }, { id: 'clubs', label: 'Clubs et associations' }, { id: 'help', label: 'Entraide' }]} />;
}

function Head() {
  const student = useIsStudent();
  return <PageHead eyebrow="Communauté" title={student ? 'Connecte-toi au campus' : 'La vie du campus'}
    subtitle={student ? 'Trouve des camarades de ta filière ou d’ailleurs, rejoins un club, demande ou propose de l’aide.' : 'Retrouvez les étudiants et le personnel, suivez les clubs et l’entraide entre étudiants.'}
    actions={<Link to="/profil#profil-public" className="btn btn-secondary"><I.edit size={16} /> Mon profil public</Link>} />;
}

// ─────────────────────────── Fil du campus ───────────────────────────

const FEED_TYPES: Record<string, { label: string; icon: keyof typeof I; tone: string }> = {
  announcement: { label: 'Annonce', icon: 'megaphone', tone: 'accent' },
  event: { label: 'Événement', icon: 'ticket', tone: 'violet' },
  opportunity: { label: 'Opportunité', icon: 'briefcase', tone: 'amber' },
  club: { label: 'Nouveau club', icon: 'star', tone: 'green' },
  help: { label: 'Entraide', icon: 'users', tone: 'rose' },
};

export function FeedPage() {
  const [type, setType] = useState('');
  const q = useQuery({ queryKey: ['feed'], queryFn: () => api.get('/social/feed?limit=60') });
  const items = (q.data ?? []).filter((i: any) => !type || i.type === type);
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <Head />
      <SectionTabs />
      <div className="feed-filters" role="group" aria-label="Filtrer le fil">
        {[['', 'Tout'], ...Object.entries(FEED_TYPES).map(([k, v]) => [k, v.label])].map(([k, label]) => (
          <button key={k} type="button" className={`chip-filter${type === k ? ' on' : ''}`} aria-pressed={type === k} onClick={() => setType(k)}>{label}</button>))}
      </div>
      {q.isLoading ? <ListSkeleton /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !items.length
        ? <Empty title="Rien de neuf pour l’instant" icon={<I.megaphone size={36} />} action={<Link to="/communaute/clubs" className="btn btn-primary">Créer un club</Link>}>Le fil se remplit avec les annonces, événements, clubs et demandes d’entraide.</Empty>
        : <ol className="feed">{items.map((i: any) => {
            const t = FEED_TYPES[i.type]; const Icon = I[t.icon];
            return (
              <li key={`${i.type}-${i.id}`} className="feed-item" data-tone={t.tone}>
                <span className="feed-icon" aria-hidden><Icon size={18} /></span>
                <Link to={i.link} className="card feed-card">
                  <div className="feed-top"><span className="feed-type">{i.type === 'help' ? (i.meta.kind === 'need' ? 'Cherche de l’aide' : 'Propose son aide') : t.label}</span>
                    {i.meta.official && <Badge kind="official">Officiel</Badge>}<span className="small faint">{relative(i.at)}</span></div>
                  <h3 className="feed-title">{i.title}</h3>
                  {i.type === 'help' ? <p className="small muted">{i.meta.author}{i.summary ? ` · ${i.summary}` : ''}</p>
                    : i.summary && <p className="small muted feed-summary">{i.summary}</p>}
                  {i.type === 'event' && i.meta.starts_at && <p className="small"><I.calendar size={14} style={{ verticalAlign: -2 }} /> {fmtDateTime(i.meta.starts_at)}</p>}
                  {i.type === 'club' && <p className="small"><strong>{i.meta.members}</strong> membre{i.meta.members > 1 ? 's' : ''} · {CLUB_CATEGORIES[i.meta.category]}</p>}
                  {i.type === 'opportunity' && i.meta.deadline && <p className="small">Avant le {fmtDate(i.meta.deadline)}</p>}
                </Link>
              </li>);
          })}</ol>}
    </div>
  );
}

// ─────────────────────────── Camarades ───────────────────────────

export function PeoplePage() {
  const [q, setQ] = useState(''); const [skill, setSkill] = useState('');
  const [program, setProgram] = useState(''); const [level, setLevel] = useState('');
  const filters = useQuery({ queryKey: ['people-filters'], queryFn: () => api.get('/social/people-filters'), staleTime: 5 * 60_000 });
  const list = useQuery<Person[]>({ queryKey: ['people', q, skill, program, level], queryFn: () => api.get(`/social/people${qs({ q, skill, program_id: program, level_id: level })}`) });
  const write = useWriteTo();
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <Head />
      <SectionTabs />
      <div className="row wrap community-filters">
        <input className="input" style={{ maxWidth: 260 }} placeholder="Nom ou accroche…" aria-label="Rechercher une personne" value={q} onChange={(e) => setQ(e.target.value)} />
        <input className="input" style={{ maxWidth: 200 }} placeholder="Compétence (ex. Python)" aria-label="Compétence" value={skill} onChange={(e) => setSkill(e.target.value)} />
        <select className="select" style={{ width: 170 }} aria-label="Filière" value={program} onChange={(e) => setProgram(e.target.value)}><option value="">Toutes les filières</option>{filters.data?.programs.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select>
        <select className="select" style={{ width: 140 }} aria-label="Niveau" value={level} onChange={(e) => setLevel(e.target.value)}><option value="">Tous niveaux</option>{filters.data?.levels.map((l: any) => <option key={l.id} value={l.id}>{l.code}</option>)}</select>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !list.data!.length
        ? <Empty title="Personne ne correspond" icon={<I.users size={36} />}>Essaie une autre compétence ou retire un filtre.</Empty>
        : <div className="people-grid">{list.data!.map((p) => (
            <article key={p.id} className="card person-card">
              <Link to={`/communaute/profil/${p.id}`} className="person-link">
                <Avatar first={p.first_name} last={p.last_name} fileId={p.avatar_file_id} size="lg" />
                <div className="grow"><h4>{p.first_name} {p.last_name}</h4><div className="small muted">{cohort(p)}</div></div>
              </Link>
              {p.headline && <p className="small person-headline">{p.headline}</p>}
              {p.skills.length > 0 && <ul className="skill-list" aria-label="Compétences">{p.skills.slice(0, 5).map((s) => <li key={s} className="skill-chip">{s}</li>)}</ul>}
              <Button size="sm" onClick={() => write.mutate(p.id)} loading={write.isPending && write.variables === p.id}><I.chat size={14} /> Écrire</Button>
            </article>))}</div>}
    </div>
  );
}

export function PersonPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['person', id], queryFn: () => api.get(`/social/people/${id}`) });
  const write = useWriteTo(); const student = useIsStudent();
  const [zoom, setZoom] = useState(false);
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const p = q.data;
  const links = Object.entries(p.links ?? {}).filter(([, v]) => safeHref(v as string));
  const LABEL: Record<string, string> = { github: 'GitHub', linkedin: 'LinkedIn', site: 'Site' };
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px', maxWidth: 820 }}>
      <Link to="/communaute" className="small"><I.chevL size={12} style={{ verticalAlign: -1 }} /> {student ? 'Camarades' : 'Annuaire'}</Link>
      <section className="card profile-hero">
        {p.avatar_file_id ? <button type="button" className="avatar-btn" aria-label={`Agrandir la photo de ${p.first_name} ${p.last_name}`} onClick={() => setZoom(true)}><Avatar first={p.first_name} last={p.last_name} fileId={p.avatar_file_id} size="lg" /></button>
          : <Avatar first={p.first_name} last={p.last_name} size="lg" />}
        {zoom && <PhotoModal fileId={p.avatar_file_id} name={`${p.first_name} ${p.last_name}`} onClose={() => setZoom(false)} />}
        <div className="grow">
          <h1 style={{ margin: 0, fontSize: "clamp(1.6rem, 4vw, 2.2rem)" }}>{p.first_name} {p.last_name}</h1>
          <div className="muted">{p.program_name ? `${p.level_code ?? ''} ${p.program_name}`.trim() : p.role_name}</div>
          {p.headline && <p style={{ marginTop: 8 }}>{p.headline}</p>}
        </div>
        {p.me ? <Link to="/profil#profil-public" className="btn btn-secondary"><I.edit size={16} /> Modifier</Link>
          : <Button variant="primary" onClick={() => write.mutate(p.id)} loading={write.isPending}><I.chat size={16} /> Écrire</Button>}
      </section>
      {p.bio && <section className="card"><h4>À propos</h4><p style={{ whiteSpace: 'pre-line' }}>{p.bio}</p></section>}
      <div className="grid cols-2">
        <section className="card"><h4>Compétences</h4>{p.skills.length ? <ul className="skill-list">{p.skills.map((s: string) => <li key={s} className="skill-chip">{s}</li>)}</ul> : <p className="small muted">Aucune compétence renseignée.</p>}
          {links.length > 0 && <div className="row wrap" style={{ marginTop: 12 }}>{links.map(([k, v]) => <a key={k} href={safeHref(v as string)} target="_blank" rel="noopener noreferrer" className="small"><I.link size={14} style={{ verticalAlign: -2 }} /> {LABEL[k] ?? k}</a>)}</div>}</section>
        <section className="card"><h4>Clubs</h4>{p.clubs.length ? <div className="divider-list">{p.clubs.map((c: any) => <Link key={c.id} to={`/communaute/clubs/${c.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><div className="grow"><strong>{c.name}</strong><div className="small muted">{CLUB_CATEGORIES[c.category]}</div></div>{c.role === 'lead' && <Badge kind="accent">Responsable</Badge>}</Link>)}</div> : <p className="small muted">Pas encore membre d’un club.</p>}</section>
      </div>
      {p.help.length > 0 && <section className="card"><h4>Entraide</h4><div className="divider-list">{p.help.map((h: any) => <div key={h.id} className="list-row"><HelpKind kind={h.kind} /><div className="grow"><strong>{h.topic}</strong><div className="small faint">{relative(h.created_at)}</div></div></div>)}</div></section>}
    </div>
  );
}

// ─────────────────────────── Clubs ───────────────────────────

export function ClubsPage() {
  const [q, setQ] = useState(''); const [category, setCategory] = useState(''); const [mine, setMine] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['clubs', q, category, mine], queryFn: () => api.get(`/social/clubs${qs({ q, category, mine: mine ? 1 : '' })}`) });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <Head />
      <SectionTabs />
      <div className="row wrap community-filters">
        <input className="input" style={{ maxWidth: 260 }} placeholder="Rechercher un club…" aria-label="Rechercher un club" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ width: 200 }} aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Toutes les catégories</option>{Object.entries(CLUB_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <label className="row small" style={{ ['--gap' as any]: '6px' }}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Mes clubs</label>
        <div className="grow" />
        <Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Créer un club</Button>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : !list.data.length
        ? <Empty title="Aucun club pour l’instant" icon={<I.users size={36} />} action={<Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Créer le premier</Button>}>Lance le club qui manque au campus.</Empty>
        : <div className="people-grid">{list.data.map((c: any) => (
            <Link key={c.id} to={`/communaute/clubs/${c.id}`} className="card club-card" style={{ color: 'inherit', textDecoration: 'none' }}>
              <div className="row spread"><Badge>{CLUB_CATEGORIES[c.category]}</Badge>{c.my_role && <Badge kind="success" dot>{c.my_role === 'lead' ? 'Responsable' : 'Membre'}</Badge>}</div>
              <h3 style={{ margin: '10px 0 4px' }}>{c.name}</h3>
              <p className="small muted club-desc">{c.description}</p>
              <div className="small" style={{ marginTop: 'auto' }}><strong>{c.members}</strong> membre{c.members > 1 ? 's' : ''}{c.contact ? ` · ${c.contact}` : ''}</div>
            </Link>))}</div>}
      {creating && <ClubForm onClose={() => setCreating(false)} />}
    </div>
  );
}

function ClubForm({ club, onClose }: { club?: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast(); const nav = useNavigate();
  const [f, setF] = useState({ name: club?.name ?? '', category: club?.category ?? 'tech', description: club?.description ?? '', contact: club?.contact ?? '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => (club ? api.patch(`/social/clubs/${club.id}`, f) : api.post('/social/clubs', f)),
    onSuccess: (r: any) => { toast(club ? 'Club mis à jour' : 'Club créé : tu en es le responsable', 'success'); qc.invalidateQueries({ queryKey: ['clubs'] }); qc.invalidateQueries({ queryKey: ['club'] }); onClose(); if (!club) nav(`/communaute/clubs/${r.id}`); },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={club ? 'Modifier le club' : 'Créer un club'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>{club ? 'Enregistrer' : 'Créer'}</Button></>}>
      <div className="stack">
        <TextField label="Nom du club" value={f.name} onChange={set('name')} error={err.name} maxLength={80} />
        <Field label="Catégorie">{(id) => <select id={id} className="select" value={f.category} onChange={set('category')}>{Object.entries(CLUB_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="Description" error={err.description} hint="20 caractères minimum : ce que fait le club, pour qui.">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={set('description')} maxLength={2000} />}</Field>
        <TextField label="Rencontres (facultatif)" placeholder="Ex. : jeudi 17 h, salle B2" value={f.contact} onChange={set('contact')} maxLength={200} />
      </div>
    </Modal>
  );
}

export function ClubPage() {
  const { id } = useParams();
  const qc = useQueryClient(); const toast = useToast(); const nav = useNavigate(); const { me } = useAuth();
  const [editing, setEditing] = useState(false); const [tab, setTab] = useState<'posts' | 'members'>('posts');
  const q = useQuery({ queryKey: ['club', id], queryFn: () => api.get(`/social/clubs/${id}`) });
  const done = (msg: string) => { toast(msg, 'success'); qc.invalidateQueries({ queryKey: ['club', id] }); qc.invalidateQueries({ queryKey: ['clubs'] }); };
  const join = useMutation({ mutationFn: () => api.post(`/social/clubs/${id}/join`), onSuccess: () => done('Bienvenue dans le club !'), onError: (e) => toast(errMsg(e), 'error') });
  const leave = useMutation({ mutationFn: () => api.post(`/social/clubs/${id}/leave`), onSuccess: (r: any) => { if (r.archived) { toast('Club fermé : tu en étais le dernier membre', 'success'); nav('/communaute/clubs'); } else done('Tu as quitté le club'); }, onError: (e) => toast(errMsg(e), 'error') });
  const promote = useMutation({ mutationFn: (v: { userId: number; role: string }) => api.post(`/social/clubs/${id}/members/${v.userId}/role`, { role: v.role }), onSuccess: () => done('Rôle mis à jour'), onError: (e) => toast(errMsg(e), 'error') });
  const close = useMutation({ mutationFn: () => api.del(`/social/clubs/${id}`), onSuccess: () => { toast('Club fermé', 'success'); qc.invalidateQueries({ queryKey: ['clubs'] }); nav('/communaute/clubs'); }, onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const c = q.data;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px', maxWidth: 900 }}>
      <Link to="/communaute/clubs" className="small"><I.chevL size={12} style={{ verticalAlign: -1 }} /> Clubs et associations</Link>
      <section className="card club-hero">
        <Badge>{CLUB_CATEGORIES[c.category]}</Badge>
        <h1 style={{ margin: '10px 0 6px' }}>{c.name}</h1>
        <p style={{ whiteSpace: 'pre-line', maxWidth: 680 }}>{c.description}</p>
        {c.contact && <p className="small muted"><I.clock size={14} style={{ verticalAlign: -2 }} /> {c.contact}</p>}
        <div className="row wrap" style={{ marginTop: 12 }}>
          {c.my_role ? <Button onClick={() => leave.mutate()} loading={leave.isPending}>Quitter le club</Button> : <Button variant="primary" onClick={() => join.mutate()} loading={join.isPending}><I.plus /> Rejoindre</Button>}
          {c.can_manage && <Button variant="ghost" onClick={() => setEditing(true)}><I.edit size={16} /> Modifier</Button>}
          {c.can_manage && <Button variant="ghost" onClick={() => { if (window.confirm('Fermer ce club ? Il disparaîtra de la liste.')) close.mutate(); }}><I.trash size={16} /> Fermer le club</Button>}
        </div>
      </section>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'posts', label: 'Publications' }, { id: 'members', label: 'Membres', count: c.members.length }]} />
      {tab === 'posts' ? <ClubFeed clubId={c.id} member={!!c.my_role} /> : (
      <section className="card"><h4>Membres</h4>
        <div className="divider-list">{c.members.map((m: any) => (
          <div key={m.id} className="list-row">
            <PersonAvatar person={m} size="sm" />
            <div className="grow"><Link to={`/communaute/profil/${m.id}`}><strong>{m.first_name} {m.last_name}</strong></Link><div className="small muted">{cohort(m)}</div></div>
            {m.role === 'lead' && <Badge kind="accent">Responsable</Badge>}
            {c.can_manage && m.id !== me?.user.id && <Button size="sm" variant="ghost" onClick={() => promote.mutate({ userId: m.id, role: m.role === 'lead' ? 'member' : 'lead' })}>{m.role === 'lead' ? 'Retirer responsable' : 'Nommer responsable'}</Button>}
          </div>))}</div>
      </section>)}
      {editing && <ClubForm club={c} onClose={() => setEditing(false)} />}
    </div>
  );
}

// ─────────────────────────── Entraide ───────────────────────────

function HelpKind({ kind }: { kind: string }) {
  return kind === 'need' ? <Badge kind="warning">Cherche de l’aide</Badge> : <Badge kind="success">Propose son aide</Badge>;
}

export function HelpPage() {
  const [kind, setKind] = useState(''); const [q, setQ] = useState(''); const [mine, setMine] = useState(false);
  const [posting, setPosting] = useState<'need' | 'offer' | null>(null);
  const qc = useQueryClient(); const toast = useToast();
  const list = useQuery({ queryKey: ['help', kind, q, mine], queryFn: () => api.get(`/social/help${qs({ kind, q, mine: mine ? 1 : '' })}`) });
  const close = useMutation({ mutationFn: (hid: number) => api.post(`/social/help/${hid}/close`), onSuccess: () => { toast('Annonce fermée', 'success'); qc.invalidateQueries({ queryKey: ['help'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  const write = useWriteTo();
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <Head />
      <SectionTabs />
      <div className="help-cta">
        <button className="card help-cta-btn need" onClick={() => setPosting('need')}><strong>Je cherche de l’aide</strong><span className="small">Une notion bloque ? Demande à tes camarades.</span></button>
        <button className="card help-cta-btn offer" onClick={() => setPosting('offer')}><strong>Je peux aider</strong><span className="small">Partage ce que tu maîtrises.</span></button>
      </div>
      <div className="row wrap community-filters">
        <input className="input" style={{ maxWidth: 260 }} placeholder="Matière, notion…" aria-label="Rechercher dans l’entraide" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ width: 200 }} aria-label="Type d’annonce" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Toutes les annonces</option><option value="need">Demandes d’aide</option><option value="offer">Offres d’aide</option></select>
        <label className="row small" style={{ ['--gap' as any]: '6px' }}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Mes annonces</label>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : !list.data.length
        ? <Empty title="Aucune annonce" icon={<I.users size={36} />}>Sois le premier à demander ou proposer de l’aide.</Empty>
        : <div className="stack">{list.data.map((h: any) => (
            <article key={h.id} className="card row" style={{ alignItems: 'flex-start' }}>
              <PersonAvatar person={{ ...h, id: h.user_id }} size="sm" />
              <div className="grow">
                <div className="row wrap" style={{ ['--gap' as any]: '6px', marginBottom: 4 }}><HelpKind kind={h.kind} />{h.status === 'closed' && <Badge>Fermée</Badge>}</div>
                <h4 style={{ margin: 0 }}>{h.topic}</h4>
                {h.details && <p className="small" style={{ margin: '4px 0' }}>{h.details}</p>}
                <div className="small muted"><Link to={`/communaute/profil/${h.user_id}`}>{h.first_name} {h.last_name}</Link>{cohort(h) ? ` · ${cohort(h)}` : ''} · {relative(h.created_at)}</div>
              </div>
              {h.mine ? (h.status === 'open' && <Button size="sm" variant="ghost" onClick={() => close.mutate(h.id)}>Fermer</Button>)
                : <Button size="sm" onClick={() => write.mutate(h.user_id)} loading={write.isPending && write.variables === h.user_id}><I.chat size={14} /> {h.kind === 'need' ? 'Proposer mon aide' : 'Demander'}</Button>}
            </article>))}</div>}
      {posting && <HelpForm kind={posting} onClose={() => setPosting(null)} />}
    </div>
  );
}

function HelpForm({ kind, onClose }: { kind: 'need' | 'offer'; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ topic: '', details: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({ mutationFn: () => api.post('/social/help', { kind, ...f }), onSuccess: () => { toast('Annonce publiée', 'success'); qc.invalidateQueries({ queryKey: ['help'] }); onClose(); }, onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } });
  return (
    <Modal title={kind === 'need' ? 'Je cherche de l’aide' : 'Je peux aider'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Publier</Button></>}>
      <div className="stack">
        <TextField label={kind === 'need' ? 'Sur quoi ?' : 'Dans quel domaine ?'} placeholder={kind === 'need' ? 'Ex. : Dijkstra, anglais technique…' : 'Ex. : Python, réseaux, rédaction…'} value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} error={err.topic} maxLength={120} />
        <Field label="Détails (facultatif)" hint="Quand es-tu disponible, à la bibliothèque ou en ligne…">{(id) => <textarea id={id} className="textarea" value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} maxLength={1000} />}</Field>
        <p className="small muted">Ton nom et ta filière seront visibles par les étudiants qui peuvent voir ton profil. On te contactera par la messagerie.</p>
      </div>
    </Modal>
  );
}

// ─────────────────────────── Édition du profil public (page Profil) ───────────────────────────

export function PublicProfileEditor() {
  const { me } = useAuth(); const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['person', String(me!.user.id)], queryFn: () => api.get(`/social/people/${me!.user.id}`) });
  const [draft, setDraft] = useState<any>(null);
  const [skill, setSkill] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: any) => api.patch('/social/me', body),
    onSuccess: () => { toast('Profil public enregistré', 'success'); setDraft(null); setErr({}); qc.invalidateQueries({ queryKey: ['person'] }); qc.invalidateQueries({ queryKey: ['people'] }); },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const cur = draft ?? { headline: q.data.headline ?? '', skills: q.data.skills ?? [], links: { github: '', linkedin: '', site: '', ...q.data.links }, profile_visibility: q.data.profile_visibility ?? 'campus' };
  const set = (patch: any) => setDraft({ ...cur, ...patch });
  const addSkill = () => { const s = skill.trim(); if (s && !cur.skills.includes(s) && cur.skills.length < 12) set({ skills: [...cur.skills, s] }); setSkill(''); };
  return (
    <section className="card stack" id="profil-public">
      <div className="row spread"><h4 style={{ margin: 0 }}>Profil public</h4><Link to={`/communaute/profil/${me!.user.id}`} className="small">Voir mon profil <I.chevR size={12} style={{ verticalAlign: -1 }} /></Link></div>
      <p className="small muted">Ce que tes camarades voient dans l’annuaire. Ni ton e-mail, ni ton téléphone, ni ton matricule ne sont jamais affichés.</p>
      <TextField label="Accroche" placeholder="Ex. : L3 SIRT, passionné de réseaux, je cherche un binôme pour le projet tuteuré" value={cur.headline} onChange={(e) => set({ headline: e.target.value })} maxLength={120} error={err.headline} />
      <Field label="Compétences" hint="12 au maximum. Entrée pour ajouter.">{(id) => (
        <div className="stack" style={{ ['--gap' as any]: '8px' }}>
          {cur.skills.length > 0 && <ul className="skill-list">{cur.skills.map((s: string) => <li key={s} className="skill-chip">{s}<button type="button" aria-label={`Retirer ${s}`} onClick={() => set({ skills: cur.skills.filter((x: string) => x !== s) })}><I.x size={12} /></button></li>)}</ul>}
          <div className="row"><input id={id} className="input" style={{ maxWidth: 240 }} value={skill} maxLength={40} placeholder="Ex. : Python" onChange={(e) => setSkill(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } }} /><Button size="sm" onClick={addSkill} disabled={!skill.trim() || cur.skills.length >= 12}>Ajouter</Button></div>
        </div>)}</Field>
      <div className="grid cols-3" style={{ ['--gap' as any]: '12px' }}>
        <TextField label="GitHub" type="url" placeholder="https://github.com/…" value={cur.links.github ?? ''} onChange={(e) => set({ links: { ...cur.links, github: e.target.value } })} error={err['links.github']} />
        <TextField label="LinkedIn" type="url" placeholder="https://linkedin.com/in/…" value={cur.links.linkedin ?? ''} onChange={(e) => set({ links: { ...cur.links, linkedin: e.target.value } })} error={err['links.linkedin']} />
        <TextField label="Site" type="url" placeholder="https://…" value={cur.links.site ?? ''} onChange={(e) => set({ links: { ...cur.links, site: e.target.value } })} error={err['links.site']} />
      </div>
      <Field label="Qui peut voir mon profil ?">{(id) => <select id={id} className="select" style={{ maxWidth: 360 }} value={cur.profile_visibility} onChange={(e) => set({ profile_visibility: e.target.value })}>
        <option value="campus">Tout le campus</option><option value="program">Ma filière seulement</option><option value="private">Personne (invisible dans l’annuaire)</option></select>}</Field>
      <div className="row"><Button variant="primary" disabled={!draft} loading={save.isPending} onClick={() => save.mutate({ ...cur, headline: cur.headline || null })}>Enregistrer</Button></div>
    </section>
  );
}
