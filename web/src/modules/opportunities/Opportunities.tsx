import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, fmtDate, safeHref } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const KINDS: Record<string, string> = { stage: 'Stage', bourse: 'Bourse', concours: 'Concours', formation: 'Formation', emploi: 'Emploi' };

export function OpportunitiesHome() {
  const { can } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const [tab, setTab] = useState<'open' | 'mine' | 'pending' | 'fav'>('open');
  const [q, setQ] = useState(''); const [kind, setKind] = useState('');
  const [adding, setAdding] = useState(false); const [alerts, setAlerts] = useState(false); const [importing, setImporting] = useState(false);
  const list = useQuery({ queryKey: ['opps', tab, q, kind], queryFn: () => api.get(`/opportunities${qs({ q, kind, mine: tab === 'mine' ? 1 : '', status: tab === 'pending' ? 'pending' : '' })}`) });
  const fav = useMutation({ mutationFn: (o: any) => api.put(`/opportunities/${o.id}/favorite`, { on: !o.favorite }), onSuccess: () => qc.invalidateQueries({ queryKey: ['opps'] }) });
  const rows = (list.data ?? []).filter((o: any) => tab !== 'fav' || o.favorite);
  const soon = (d?: string) => d && new Date(d).getTime() - Date.now() < 7 * 86400_000;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniOpportunités" title="Stages, bourses et concours" subtitle="Offres relevées sur emploi.ci et les sites officiels de l’État, vérifiées par la Scolarité. Chaque offre renvoie à sa source."
        actions={<><Button onClick={() => setAlerts(true)}><I.bell size={16} /> Mes alertes</Button>{can('opportunities.approve') && <Button onClick={() => setImporting(true)}><I.upload size={16} /> Importer (CSV)</Button>}<Button variant="primary" onClick={() => setAdding(true)}><I.plus /> Proposer</Button></>} />
      <SyncStatus />
      <SourcesPanel />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'open', label: 'Ouvertes' }, { id: 'fav', label: 'Favoris' }, { id: 'mine', label: 'Mes propositions' }, ...(can('opportunities.approve') ? [{ id: 'pending' as const, label: 'À valider' }] : [])]} />
      <div className="row wrap"><input className="input" style={{ maxWidth: 300 }} placeholder="Rechercher…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} /><select className="select" style={{ width: 170 }} aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Tous les types</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : rows.length === 0 ? <Empty title="Aucune opportunité" icon={<I.briefcase size={36} />}>Rien à afficher pour le moment.</Empty> : (
        <div className="stack">{rows.map((o: any) => (
          <div key={o.id} className="card row" style={{ alignItems: 'flex-start' }}>
            <div className="grow"><div className="row wrap" style={{ ['--gap' as any]: '6px', marginBottom: 4 }}><Badge kind="accent">{KINDS[o.kind]}</Badge>{o.official && <Badge kind="official">Site officiel</Badge>}{o.status === 'pending' && <Badge kind="warning">En attente de validation</Badge>}{o.status === 'rejected' && <Badge kind="danger">Refusée</Badge>}{soon(o.deadline) && o.status === 'approved' && <Badge kind="danger" dot>Bientôt clôturée</Badge>}</div>
              <Link to={`/opportunites/${o.id}`}><h4>{o.title}</h4></Link><div className="small muted">{o.organization}{o.location ? ` · ${o.location}` : ''}{o.deadline ? ` · avant le ${fmtDate(o.deadline)}` : ''}</div>
              <SourceLine o={o} />
              <p className="small" style={{ marginTop: 6, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{o.description}</p></div>
            <Button variant="ghost" size="sm" icon aria-label="Favori" aria-pressed={!!o.favorite} onClick={() => fav.mutate(o)}><I.star style={{ fill: o.favorite ? 'var(--warning-500)' : 'none', color: o.favorite ? 'var(--warning-500)' : undefined }} /></Button>
          </div>))}</div>)}
      {adding && <OppForm onClose={() => setAdding(false)} />}
      {alerts && <AlertsModal onClose={() => setAlerts(false)} />}
      {importing && <ImportOpportunities onClose={() => setImporting(false)} />}
    </div>
  );
}

function OppForm({ onClose }: { onClose: () => void }) {
  const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ kind: 'stage', title: '', organization: '', description: '', eligibility: '', location: '', deadline: '', url: '', source: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({ mutationFn: () => api.post('/opportunities', { ...f, deadline: f.deadline || null, url: f.url || null, source: f.source || null }), onSuccess: (r) => { toast(r.status === 'approved' ? 'Opportunité publiée' : 'Proposition envoyée pour validation', 'success'); qc.invalidateQueries({ queryKey: ['opps'] }); onClose(); }, onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } });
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
        <TextField label="Lien vers l’offre d’origine" required type="url" placeholder="https://www.emploi.ci/… ou https://….gouv.ci/…" hint="Obligatoire : l’adresse exacte de l’offre sur emploi.ci ou sur le site officiel." value={f.url} onChange={set('url')} error={err.url} />
        <TextField label="Source" list="opp-sources" placeholder="Déduite du lien si vide" value={f.source} onChange={set('source')} error={err.source} />
        <SourcesDatalist />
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
      <div className="row wrap"><Badge kind="accent">{KINDS[o.kind]}</Badge>{o.official && <Badge kind="official">Site officiel de l’État</Badge>}{o.status === 'pending' && <Badge kind="warning">En attente de validation</Badge>}</div>
      <h1>{o.title}</h1><div className="muted">{o.organization}{o.location ? ` · ${o.location}` : ''}</div>
      <SourceLine o={o} detailed />
      {o.deadline && <div className="alert info"><I.clock size={16} /> Date limite : <strong>{fmtDate(o.deadline, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong></div>}
      <p style={{ whiteSpace: 'pre-wrap' }}>{o.description}</p>
      {o.eligibility && <div className="card"><div className="eyebrow" style={{ marginBottom: 6 }}>Conditions d’éligibilité</div><p style={{ whiteSpace: 'pre-wrap' }}>{o.eligibility}</p></div>}
      {safeHref(o.url) && <div><a className="btn btn-primary" href={safeHref(o.url)} target="_blank" rel="noopener noreferrer">{o.source ? `Voir l’offre sur ${o.source}` : 'Voir l’offre d’origine'} <I.link size={15} /></a></div>}
      {o.status === 'pending' && can('opportunities.approve') && <div className="card stack"><div className="eyebrow">Validation</div><Field label="Note (visible du proposant)">{(fid) => <textarea id={fid} className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />}</Field><div className="row"><Button variant="primary" loading={review.isPending} onClick={() => review.mutate('approved')}>Approuver et publier</Button><Button variant="danger" onClick={() => review.mutate('rejected')}>Refuser</Button></div></div>}
    </div>
  );
}

type Source = { id: string; name: string; url: string; kinds: string[]; official: boolean; description: string };
const useSources = () => useQuery<Source[]>({ queryKey: ['opp-sources'], queryFn: () => api.get('/opportunities/sources'), staleTime: Infinity });

/** « Source : Portail des bourses… · vérifiée le 16 déc. 2026 » sous chaque offre. */
function SourceLine({ o, detailed }: { o: any; detailed?: boolean }) {
  if (!o.source && !o.verified_at) return null;
  return (
    <div className="small muted" style={{ marginTop: 4 }}>
      {o.source && <>Source : <strong>{o.source}</strong></>}
      {o.verified_at && <> · vérifiée le {fmtDate(o.verified_at)}</>}
      {detailed && !o.official && o.source && <> · site non gouvernemental : confirmez les conditions auprès de l’organisme</>}
    </div>
  );
}

function SourcesDatalist() {
  const q = useSources();
  return <datalist id="opp-sources">{(q.data ?? []).map((s) => <option key={s.id} value={s.name} />)}</datalist>;
}

/** Où sont relevées les offres : emploi.ci et les sites de l'État. */
function SourcesPanel() {
  const q = useSources();
  if (!q.data?.length) return null;
  return (
    <details className="card" aria-label="Sources des offres">
      <summary><strong>Nos sources</strong> <span className="small muted">· emploi.ci et sites officiels de l’État</span></summary>
      <ul className="stack" style={{ ['--gap' as any]: '10px', marginTop: 12, paddingLeft: 0, listStyle: 'none' }}>
        {q.data.map((s) => (
          <li key={s.id}>
            <a href={safeHref(s.url)} target="_blank" rel="noopener noreferrer"><strong>{s.name}</strong></a>{' '}
            {s.official ? <Badge kind="official">Officiel</Badge> : <Badge>Référence</Badge>}{' '}
            <span className="small muted">{s.kinds.map((k) => KINDS[k]).join(', ')}</span>
            <div className="small muted">{s.description}</div>
          </li>
        ))}
      </ul>
    </details>
  );
}

const MODEL = 'type;titre;organisme;description;eligibilite;lieu;date_limite;lien;source\n'
  + 'bourse;Bourses d’études à Maurice;Gouvernement de Maurice;Bourses annoncées par le ministère des Affaires étrangères.;Voir le communiqué officiel;Maurice;22/02/2027;https://bourses.diplomatie.gouv.ci/bourse/details/292;Portail des bourses — ministère des Affaires étrangères\n';

async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

/** Import CSV (Scolarité) : offres relevées sur emploi.ci ou un site officiel. Vérification à blanc, puis publication tout-ou-rien. */
function ImportOpportunities({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [csv, setCsv] = useState(''); const [name, setName] = useState('');
  const [res, setRes] = useState<any>(null); const [err, setErr] = useState('');
  const check = useMutation({ mutationFn: () => api.post('/opportunities/import', { csv, dry_run: true }), onSuccess: (r) => { setRes(r); setErr(''); }, onError: (e) => { setRes(null); setErr(errMsg(e)); } });
  const write = useMutation({ mutationFn: () => api.post('/opportunities/import', { csv, dry_run: false }),
    onSuccess: (r) => { toast(`${r.written} offre${r.written > 1 ? 's' : ''} publiée${r.written > 1 ? 's' : ''}`, 'success'); qc.invalidateQueries({ queryKey: ['opps'] }); onClose(); },
    onError: (e) => setErr(errMsg(e)) });
  function pick(f: File | null) { if (!f) return; setName(f.name); setRes(null); setErr(''); void readText(f).then(setCsv); }
  function downloadModel() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + MODEL], { type: 'text/csv;charset=utf-8' })); a.download = 'modele-opportunites.csv'; a.click(); URL.revokeObjectURL(a.href);
  }
  const ok = res && res.errors.length === 0 && res.importable > 0;
  return (
    <Modal title="Importer des offres (CSV)" wide onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button>
        <Button loading={check.isPending} disabled={!csv} onClick={() => check.mutate()}>Vérifier le fichier</Button>
        <Button variant="primary" loading={write.isPending} disabled={!ok} onClick={() => write.mutate()}>{res?.importable ? `Publier ${res.importable} offre${res.importable > 1 ? 's' : ''}` : 'Publier'}</Button></>}>
      <div className="stack">
        <p className="small muted">Relevez les offres sur emploi.ci ou sur un site officiel (bourses.diplomatie.gouv.ci, fonctionpublique.gouv.ci, AEJ…). Colonnes : <code>type</code> (stage, bourse, concours, formation, emploi), <code>titre</code>, <code>organisme</code>, <code>description</code>, <code>lien</code> (obligatoires), puis <code>eligibilite</code>, <code>lieu</code>, <code>date_limite</code> (JJ/MM/AAAA) et <code>source</code>. Les liens déjà présents sont ignorés.</p>
        <div className="row wrap"><FilePicker onPick={pick} accept=".csv,text/csv,text/plain" label="Choisir un fichier CSV" /><Button variant="ghost" size="sm" onClick={downloadModel}>Télécharger un modèle</Button>{name && <span className="small muted">{name}</span>}</div>
        {err && <div className="alert error" role="alert">{err}</div>}
        {res && (
          <div className="stack" role="region" aria-label="Résultat de la vérification">
            <div className="row wrap">
              <Badge kind={res.errors.length ? 'danger' : 'success'} dot>{res.errors.length ? `${res.errors.length} ligne(s) à corriger` : 'Aucune erreur'}</Badge>
              <Badge kind="accent">{res.importable} à publier</Badge>
              {res.duplicates > 0 && <Badge>{res.duplicates} déjà présente(s)</Badge>}
            </div>
            {res.errors.length > 0 && (
              <div className="table-wrap"><table className="table"><thead><tr><th>Ligne</th><th>À corriger</th></tr></thead>
                <tbody>{res.errors.slice(0, 60).map((e: any) => <tr key={e.line}><td><strong>{e.line}</strong></td><td>{e.message}</td></tr>)}</tbody></table></div>
            )}
            {res.preview.length > 0 && (
              <div className="table-wrap"><table className="table"><thead><tr><th>Ligne</th><th>Type</th><th>Offre</th><th>Date limite</th><th>Source</th></tr></thead>
                <tbody>{res.preview.map((p: any) => <tr key={p.line}><td>{p.line}</td><td>{KINDS[p.kind]}</td><td>{p.title}<div className="small muted">{p.organization}</div></td><td>{p.deadline ? fmtDate(p.deadline) : '—'}</td><td>{p.source}</td></tr>)}</tbody></table></div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Synchronisation automatique des offres emploi.ci (via la page publique de l'Agence Emploi Jeunes). */
function SyncStatus() {
  const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery<any>({ queryKey: ['opp-sync'], queryFn: () => api.get('/opportunities/sync'), refetchInterval: (query) => (query.state.data?.running ? 5000 : false) });
  const run = useMutation({ mutationFn: () => api.post('/opportunities/sync'), onSuccess: () => { toast('Synchronisation lancée : les nouvelles offres arrivent dans quelques minutes', 'success'); qc.invalidateQueries({ queryKey: ['opp-sync'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  const d = q.data;
  if (!d || (!d.enabled && !d.count && !can('opportunities.approve'))) return null;
  const last = d.last;
  return (
    <div className="card row wrap" style={{ alignItems: 'center', ['--gap' as any]: '10px' }} aria-live="polite">
      <div className="grow small">
        <strong>Offres emploi.ci synchronisées automatiquement</strong>
        <span className="muted"> · {d.count} offre{d.count > 1 ? 's' : ''}</span>
        <div className="muted">
          {d.running ? 'Synchronisation en cours…'
            : last ? (last.ok ? `Dernière mise à jour le ${fmtDate(last.at, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}${last.added ? ` · ${last.added} nouvelle${last.added > 1 ? 's' : ''}` : ''}` : `Dernière tentative échouée : ${last.error}`)
            : 'Pas encore synchronisé.'}
          {' '}Reprises de la page publique de l’<a href={safeHref(d.via)} target="_blank" rel="noopener noreferrer">Agence Emploi Jeunes</a>{d.enabled ? `, toutes les ${d.everyHours} h` : ' (synchronisation désactivée)'}.
        </div>
      </div>
      {can('opportunities.approve') && <Button size="sm" loading={run.isPending || d.running} onClick={() => run.mutate()}>Synchroniser maintenant</Button>}
    </div>
  );
}
