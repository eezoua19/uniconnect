import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, fmtDate, relative } from '../../lib/api';
import { Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, Modal, PageHead, Tabs, TextField, STATUS_LABEL, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const kindOf = (s: string) => (s === 'recovered' ? 'success' : s === 'closed' ? undefined : s === 'claim' ? 'warning' : s === 'found' ? 'accent' : 'danger') as any;

export function LostHome() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [category, setCategory] = useState('');
  const [tab, setTab] = useState<'active' | 'mine' | 'all'>('active');
  const [params, setParams] = useSearchParams();
  const [declaring, setDeclaring] = useState(params.get('declare') === '1');
  const prefill = params.get('declare') === '1' ? { kind: params.get('kind') ?? undefined, title: (params.get('title') ?? '').slice(0, 120), location: (params.get('location') ?? '').slice(0, 160) } : undefined;
  const meta = useQuery({ queryKey: ['lost-meta'], queryFn: () => api.get('/lost/meta') });
  const list = useQuery({ queryKey: ['lost', q, kind, category, tab], queryFn: () => api.get(`/lost${qs({ q, kind, category, mine: tab === 'mine' ? 1 : '', status: tab === 'all' ? 'all' : 'active' })}`), placeholderData: (p) => p });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniTrouve" title="Objets perdus et retrouvés" subtitle="Déclarez, cherchez et récupérez. Vos coordonnées restent privées : le contact passe par UniChat."
        actions={<Button variant="primary" data-uni="lost-declare" onClick={() => setDeclaring(true)}><I.plus /> Déclarer un objet</Button>} />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'active', label: 'En cours' }, { id: 'mine', label: 'Mes déclarations' }, { id: 'all', label: 'Historique' }]} />
      <div className="row wrap">
        <input className="input" style={{ maxWidth: 280 }} placeholder="Rechercher un objet, un lieu…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="segmented" role="group" aria-label="Type"><button aria-pressed={kind === ''} onClick={() => setKind('')}>Tous</button><button aria-pressed={kind === 'lost'} onClick={() => setKind('lost')}>Perdus</button><button aria-pressed={kind === 'found'} onClick={() => setKind('found')}>Trouvés</button></div>
        <select className="select" style={{ width: 200 }} aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Toutes catégories</option>{meta.data?.categories.map((c: string) => <option key={c}>{c}</option>)}</select>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0 ? <Empty title="Aucune déclaration" icon={<I.box size={36} />} action={<Button variant="primary" onClick={() => setDeclaring(true)}><I.plus /> Déclarer un objet</Button>}>Rien ne correspond. Déclarez votre objet pour que la communauté puisse vous aider.</Empty> : (
        <div className="grid cols-3">
          {list.data.map((i: any) => (
            <Link to={`/trouve/${i.id}`} key={i.id} className="card interactive" style={{ color: 'inherit', textDecoration: 'none', padding: 0, overflow: 'hidden', opacity: i.hidden ? 0.5 : 1 }}>
              <div style={{ height: 130, background: 'var(--mineral-100)', display: 'grid', placeItems: 'center' }}>{i.photo_file_id ? <img src={`/api/files/${i.photo_file_id}/preview`} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <I.box size={40} style={{ color: 'var(--mineral-300)' }} />}</div>
              <div style={{ padding: 16 }}>
                <div className="row wrap" style={{ marginBottom: 6, ['--gap' as any]: '6px' }}><Badge kind={kindOf(i.status)}>{STATUS_LABEL[i.status]}</Badge><Badge>{i.kind === 'lost' ? 'Perdu' : 'Trouvé'}</Badge>{i.hidden ? <Badge kind="warning">Masqué</Badge> : null}</div>
                <h4>{i.title}</h4>
                <div className="small muted" style={{ marginTop: 4 }}><I.pin size={13} style={{ verticalAlign: -2 }} /> {i.location} · {fmtDate(i.occurred_on)}</div>
              </div>
            </Link>))}
        </div>)}
      {declaring && meta.data && <DeclareForm categories={meta.data.categories ?? []} prefill={prefill} onClose={() => { setDeclaring(false); if (params.has('declare')) setParams({}, { replace: true }); }} />}
    </div>
  );
}

function DeclareForm({ categories, onClose, prefill }: { categories: string[]; onClose: () => void; prefill?: { kind?: string; title?: string; location?: string } }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ kind: prefill?.kind === 'found' ? 'found' : 'lost', title: prefill?.title ?? '', description: '', category: categories[0] ?? 'Autre', location: prefill?.location ?? '', occurred_on: new Date().toISOString().slice(0, 10) });
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  async function submit() {
    setBusy(true); setErr({});
    try {
      const up = photo ? await api.upload(photo, 'lost') : null;
      await api.post('/lost', { ...f, photo_file_id: up?.id ?? null });
      toast('Déclaration publiée', 'success'); qc.invalidateQueries({ queryKey: ['lost'] }); onClose();
    } catch (e: any) { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  return (
    <Modal title="Déclarer un objet" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={busy} onClick={submit}>Publier</Button></>}>
      <div className="stack">
        <div className="segmented" role="group" aria-label="Type de déclaration" style={{ alignSelf: 'flex-start' }}><button aria-pressed={f.kind === 'lost'} onClick={() => setF({ ...f, kind: 'lost' })}>J’ai perdu</button><button aria-pressed={f.kind === 'found'} onClick={() => setF({ ...f, kind: 'found' })}>J’ai trouvé</button></div>
        <TextField label="Titre" placeholder="Ex. Clé USB noire, sac à dos bleu" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} error={err.title} />
        <Field label="Description" error={err.description} hint="Signes distinctifs (sans donnée personnelle)">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Catégorie">{(id) => <select id={id} className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{categories.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
          <TextField label="Date" type="date" max={new Date().toISOString().slice(0, 10)} value={f.occurred_on} onChange={(e) => setF({ ...f, occurred_on: e.target.value })} />
        </div>
        <TextField label="Lieu" placeholder="Ex. Bibliothèque, salle B-101" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} error={err.location} />
        <FilePicker onPick={setPhoto} accept=".png,.jpg,.jpeg,.webp" label="Ajouter une photo" />
      </div>
    </Modal>
  );
}

export function LostDetail() {
  const { id } = useParams();
  const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['lost', id], queryFn: () => api.get(`/lost/${id}`) });
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  const setStatus = useMutation({ mutationFn: (status: string) => api.patch(`/lost/${id}/status`, { status }), onSuccess: () => { toast('Statut mis à jour', 'success'); qc.invalidateQueries({ queryKey: ['lost'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  const contact = useMutation({ mutationFn: () => api.post(`/lost/${id}/contact`), onSuccess: (r) => nav(`/chat/${r.conversationId}`), onError: (e) => toast(errMsg(e), 'error') });
  const report = useMutation({ mutationFn: () => api.post(`/lost/${id}/report`, { reason }), onSuccess: () => { toast('Signalement transmis aux modérateurs', 'success'); setReporting(false); }, onError: (e) => toast(errMsg(e), 'error') });
  const hide = useMutation({ mutationFn: (hidden: boolean) => api.patch(`/lost/${id}/visibility`, { hidden }), onSuccess: () => qc.invalidateQueries({ queryKey: ['lost'] }) });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const i = q.data;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px', maxWidth: 820 }}>
      <Link to="/trouve" className="small"><I.chevL size={12} /> Tous les objets</Link>
      <div className="row wrap"><Badge kind={kindOf(i.status)}>{STATUS_LABEL[i.status]}</Badge><Badge>{i.kind === 'lost' ? 'Objet perdu' : 'Objet trouvé'}</Badge><Badge>{i.category}</Badge>{i.hidden ? <Badge kind="warning">Masqué par la modération</Badge> : null}</div>
      <h1>{i.title}</h1>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          {i.photo_file_id && <img src={`/api/files/${i.photo_file_id}/preview`} alt={i.title} style={{ borderRadius: 12, border: '1px solid var(--border)' }} />}
          <p style={{ whiteSpace: 'pre-wrap' }}>{i.description}</p>
          <div className="small muted"><I.pin size={14} style={{ verticalAlign: -2 }} /> {i.location} · {fmtDate(i.occurred_on)}<br />Déclaré {relative(i.created_at)} par {i.reporter_first_name}</div>
        </div>
        <div className="stack">
          {!i.mine && i.status !== 'closed' && i.status !== 'recovered' && <Button variant="primary" size="lg" loading={contact.isPending} onClick={() => contact.mutate()}><I.chat /> Contacter {i.reporter_first_name} via UniChat</Button>}
          {!i.mine && i.status !== 'closed' && i.status !== 'recovered' && i.status !== 'claim' && <Button onClick={() => setStatus.mutate('claim')}>Signaler une réclamation</Button>}
          {(i.mine || i.canModerate) && i.transitions.length > 0 && (
            <div className="card"><div className="eyebrow" style={{ marginBottom: 8 }}>Faire évoluer le statut</div><div className="row wrap">{i.transitions.map((s: string) => <Button key={s} size="sm" onClick={() => setStatus.mutate(s)}>{STATUS_LABEL[s]}</Button>)}</div></div>)}
          {i.canModerate && <Button variant="ghost" onClick={() => hide.mutate(!i.hidden)}>{i.hidden ? 'Rétablir la publication' : 'Masquer (modération)'}</Button>}
          {!i.mine && <Button variant="ghost" size="sm" onClick={() => setReporting(true)}>Signaler cette publication</Button>}
          <div className="card"><div className="eyebrow" style={{ marginBottom: 8 }}>Historique</div>
            {i.events.map((e: any, n: number) => <div key={n} className="small" style={{ marginBottom: 6 }}><strong>{STATUS_LABEL[e.to_status]}</strong> · {e.actor_first_name} · {relative(e.at)}{e.note ? ` — ${e.note}` : ''}</div>)}</div>
        </div>
      </div>
      {reporting && <Modal title="Signaler cette publication" onClose={() => setReporting(false)} footer={<><Button variant="ghost" onClick={() => setReporting(false)}>Annuler</Button><Button variant="danger" loading={report.isPending} disabled={reason.trim().length < 5} onClick={() => report.mutate()}>Signaler</Button></>}>
        <Field label="Motif">{(fid) => <textarea id={fid} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contenu inapproprié, doublon, fausse déclaration…" />}</Field></Modal>}
    </div>
  );
}
