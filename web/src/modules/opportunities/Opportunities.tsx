import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, fmtDate, safeHref } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const KINDS: Record<string, string> = { stage: 'Stage', bourse: 'Bourse', concours: 'Concours', formation: 'Formation', emploi: 'Emploi' };

export function OpportunitiesHome() {
  const { can } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const [tab, setTab] = useState<'open' | 'mine' | 'pending' | 'fav'>('open');
  const [q, setQ] = useState(''); const [kind, setKind] = useState('');
  const [adding, setAdding] = useState(false); const [alerts, setAlerts] = useState(false);
  const list = useQuery({ queryKey: ['opps', tab, q, kind], queryFn: () => api.get(`/opportunities${qs({ q, kind, mine: tab === 'mine' ? 1 : '', status: tab === 'pending' ? 'pending' : '' })}`) });
  const fav = useMutation({ mutationFn: (o: any) => api.put(`/opportunities/${o.id}/favorite`, { on: !o.favorite }), onSuccess: () => qc.invalidateQueries({ queryKey: ['opps'] }) });
  const rows = (list.data ?? []).filter((o: any) => tab !== 'fav' || o.favorite);
  const soon = (d?: string) => d && new Date(d).getTime() - Date.now() < 7 * 86400_000;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniOpportunités" title="Stages, bourses et concours" subtitle="Opportunités validées par l’université. Vérifiez toujours les conditions sur le site officiel."
        actions={<><Button onClick={() => setAlerts(true)}><I.bell size={16} /> Mes alertes</Button><Button variant="primary" onClick={() => setAdding(true)}><I.plus /> Proposer</Button></>} />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'open', label: 'Ouvertes' }, { id: 'fav', label: 'Favoris' }, { id: 'mine', label: 'Mes propositions' }, ...(can('opportunities.approve') ? [{ id: 'pending' as const, label: 'À valider' }] : [])]} />
      <div className="row wrap"><input className="input" style={{ maxWidth: 300 }} placeholder="Rechercher…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} /><select className="select" style={{ width: 170 }} aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Tous les types</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : rows.length === 0 ? <Empty title="Aucune opportunité" icon={<I.briefcase size={36} />}>Rien à afficher pour le moment.</Empty> : (
        <div className="stack">{rows.map((o: any) => (
          <div key={o.id} className="card row" style={{ alignItems: 'flex-start' }}>
            <div className="grow"><div className="row wrap" style={{ ['--gap' as any]: '6px', marginBottom: 4 }}><Badge kind="accent">{KINDS[o.kind]}</Badge>{o.status === 'pending' && <Badge kind="warning">En attente de validation</Badge>}{o.status === 'rejected' && <Badge kind="danger">Refusée</Badge>}{soon(o.deadline) && o.status === 'approved' && <Badge kind="danger" dot>Bientôt clôturée</Badge>}</div>
              <Link to={`/opportunites/${o.id}`}><h4>{o.title}</h4></Link><div className="small muted">{o.organization}{o.location ? ` · ${o.location}` : ''}{o.deadline ? ` · avant le ${fmtDate(o.deadline)}` : ''}</div>
              <p className="small" style={{ marginTop: 6, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{o.description}</p></div>
            <Button variant="ghost" size="sm" icon aria-label="Favori" aria-pressed={!!o.favorite} onClick={() => fav.mutate(o)}><I.star style={{ fill: o.favorite ? 'var(--warning-500)' : 'none', color: o.favorite ? 'var(--warning-500)' : undefined }} /></Button>
          </div>))}</div>)}
      {adding && <OppForm onClose={() => setAdding(false)} />}
      {alerts && <AlertsModal onClose={() => setAlerts(false)} />}
    </div>
  );
}

function OppForm({ onClose }: { onClose: () => void }) {
  const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ kind: 'stage', title: '', organization: '', description: '', eligibility: '', location: '', deadline: '', url: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({ mutationFn: () => api.post('/opportunities', { ...f, deadline: f.deadline || null, url: f.url || null }), onSuccess: (r) => { toast(r.status === 'approved' ? 'Opportunité publiée' : 'Proposition envoyée pour validation', 'success'); qc.invalidateQueries({ queryKey: ['opps'] }); onClose(); }, onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Proposer une opportunité" wide onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>{can('opportunities.approve') ? 'Publier' : 'Envoyer pour validation'}</Button></>}>
      <div className="stack">
        {!can('opportunities.approve') && <div className="alert info">Votre proposition sera relue par un responsable avant publication.</div>}
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><Field label="Type">{(id) => <select id={id} className="select" value={f.kind} onChange={set('kind')}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field><TextField label="Organisation" value={f.organization} onChange={set('organization')} error={err.organization} /></div>
        <TextField label="Titre" value={f.title} onChange={set('title')} error={err.title} />
        <Field label="Description" error={err.description}>{(id) => <textarea id={id} className="textarea" value={f.description} onChange={set('description')} />}</Field>
        <Field label="Conditions d’éligibilité">{(id) => <textarea id={id} className="textarea" style={{ minHeight: 64 }} value={f.eligibility} onChange={set('eligibility')} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Lieu" value={f.location} onChange={set('location')} /><TextField label="Date limite" type="date" value={f.deadline} onChange={set('deadline')} /></div>
        <TextField label="Lien officiel" type="url" placeholder="https://…" value={f.url} onChange={set('url')} error={err.url} />
      </div>
    </Modal>
  );
}

function AlertsModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const q = useQuery({ queryKey: ['opp-alerts'], queryFn: () => api.get('/opportunities/alerts/me') });
  const [sel, setSel] = useState<string[] | null>(null);
  const cur = sel ?? q.data ?? [];
  const save = useMutation({ mutationFn: () => api.put('/opportunities/alerts/me', { kinds: cur }), onSuccess: () => { toast('Alertes enregistrées', 'success'); onClose(); } });
  return (
    <Modal title="Mes alertes" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Enregistrer</Button></>}>
      <p className="muted" style={{ marginBottom: 12 }}>Recevez une notification quand une opportunité de ces types est publiée.</p>
      <div className="stack" style={{ ['--gap' as any]: '10px' }}>{Object.entries(KINDS).map(([k, v]) => <label key={k} className="check"><input type="checkbox" checked={cur.includes(k)} onChange={(e) => setSel(e.target.checked ? [...cur, k] : cur.filter((x: string) => x !== k))} /> {v}</label>)}</div>
    </Modal>
  );
}

export function OpportunityDetail() {
  const { id } = useParams(); const { can } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['opp', id], queryFn: () => api.get(`/opportunities/${id}`) });
  const [note, setNote] = useState('');
  const review = useMutation({ mutationFn: (decision: string) => api.post(`/opportunities/${id}/review`, { decision, note }), onSuccess: () => { toast('Décision enregistrée', 'success'); qc.invalidateQueries(); }, onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const o = q.data;
  return (
    <div className="stack" style={{ ['--gap' as any]: '18px', maxWidth: 780 }}>
      <Link to="/opportunites" className="small"><I.chevL size={12} /> Toutes les opportunités</Link>
      <div className="row wrap"><Badge kind="accent">{KINDS[o.kind]}</Badge>{o.status === 'pending' && <Badge kind="warning">En attente de validation</Badge>}</div>
      <h1>{o.title}</h1><div className="muted">{o.organization}{o.location ? ` · ${o.location}` : ''}</div>
      {o.deadline && <div className="alert info"><I.clock size={16} /> Date limite : <strong>{fmtDate(o.deadline, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong></div>}
      <p style={{ whiteSpace: 'pre-wrap' }}>{o.description}</p>
      {o.eligibility && <div className="card"><div className="eyebrow" style={{ marginBottom: 6 }}>Conditions d’éligibilité</div><p style={{ whiteSpace: 'pre-wrap' }}>{o.eligibility}</p></div>}
      {safeHref(o.url) && <div><a className="btn btn-primary" href={safeHref(o.url)} target="_blank" rel="noopener noreferrer">Voir l’offre officielle <I.link size={15} /></a></div>}
      {o.status === 'pending' && can('opportunities.approve') && <div className="card stack"><div className="eyebrow">Validation</div><Field label="Note (visible du proposant)">{(fid) => <textarea id={fid} className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />}</Field><div className="row"><Button variant="primary" loading={review.isPending} onClick={() => review.mutate('approved')}>Approuver et publier</Button><Button variant="danger" onClick={() => review.mutate('rejected')}>Refuser</Button></div></div>}
    </div>
  );
}
