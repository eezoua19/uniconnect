import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtDateTime } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Progress, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const KINDS: Record<string, string> = { conference: 'Conférence', formation: 'Formation', concours: 'Concours', portes_ouvertes: 'Portes ouvertes', sport: 'Sport', associatif: 'Associatif', culture: 'Culture' };

export function EventsHome() {
  const { can } = useAuth();
  const [scope, setScope] = useState<'upcoming' | 'mine' | 'organized' | 'past'>('upcoming');
  const [kind, setKind] = useState('');
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['events', scope, kind], queryFn: () => api.get(`/events?scope=${scope}${kind ? `&kind=${kind}` : ''}`) });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniEvents" title="Événements universitaires" subtitle="Conférences, concours, formations et vie associative."
        actions={can('events.organize') && <Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Organiser</Button>} />
      <div className="row wrap spread" data-uni="events-list">
        <Tabs value={scope} onChange={setScope} items={[{ id: 'upcoming', label: 'À venir' }, { id: 'mine', label: 'Mes inscriptions' }, ...(can('events.organize') ? [{ id: 'organized' as const, label: 'Organisés par moi' }] : []), { id: 'past', label: 'Passés' }]} />
        <select className="select" style={{ width: 190 }} aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Tous les types</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0 ? <Empty title="Aucun événement" icon={<I.ticket size={36} />}>Rien à afficher pour ce filtre.</Empty> : (
        <div className="grid cols-2">{list.data.map((e: any) => {
          const d = new Date(e.starts_at);
          return (
            <Link key={e.id} to={`/evenements/${e.id}`} className="card interactive row" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'stretch', ['--gap' as any]: '18px', opacity: e.status === 'cancelled' ? 0.6 : 1 }}>
              <div className="date-tile"><span>{d.toLocaleDateString('fr-FR', { month: 'short', timeZone: 'Africa/Abidjan' })}</span><strong>{d.toLocaleDateString('fr-FR', { day: 'numeric', timeZone: 'Africa/Abidjan' })}</strong></div>
              <div className="grow"><div className="row wrap" style={{ ['--gap' as any]: '6px', marginBottom: 4 }}><Badge kind="accent">{KINDS[e.kind]}</Badge>{e.status === 'cancelled' && <Badge kind="danger">Annulé</Badge>}{e.my_status === 'registered' && <Badge kind="success" dot>Inscrit</Badge>}</div>
                <h4>{e.title}</h4><div className="small muted">{fmtDateTime(e.starts_at)} · {e.location}</div>
                {e.capacity ? <div style={{ marginTop: 8 }}><Progress label="Places occupées" value={(e.registered / e.capacity) * 100} kind={e.registered >= e.capacity ? 'warning' : undefined} /><div className="small faint">{e.registered}/{e.capacity} places</div></div> : <div className="small faint" style={{ marginTop: 6 }}>{e.registered} inscrit{e.registered > 1 ? 's' : ''}</div>}</div>
            </Link>);
        })}</div>)}
      {creating && <EventForm onClose={() => setCreating(false)} />}
    </div>
  );
}

function EventForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ title: '', description: '', kind: 'conference', location: '', starts_at: '', ends_at: '', capacity: '', registration_deadline: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.post('/events', { ...f, starts_at: new Date(f.starts_at).toISOString(), ends_at: new Date(f.ends_at).toISOString(), capacity: f.capacity ? Number(f.capacity) : null, registration_deadline: f.registration_deadline ? new Date(f.registration_deadline).toISOString() : null }),
    onSuccess: () => { toast('Événement publié', 'success'); qc.invalidateQueries({ queryKey: ['events'] }); onClose(); }, onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Organiser un événement" wide onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={!f.title || !f.starts_at || !f.ends_at} onClick={() => m.mutate()}>Publier</Button></>}>
      <div className="stack">
        <TextField label="Titre" value={f.title} onChange={set('title')} error={err.title} />
        <Field label="Description" error={err.description}>{(id) => <textarea id={id} className="textarea" value={f.description} onChange={set('description')} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Type">{(id) => <select id={id} className="select" value={f.kind} onChange={set('kind')}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
          <TextField label="Lieu" value={f.location} onChange={set('location')} error={err.location} />
          <TextField label="Début" type="datetime-local" value={f.starts_at} onChange={set('starts_at')} /><TextField label="Fin" type="datetime-local" value={f.ends_at} onChange={set('ends_at')} />
          <TextField label="Places (vide = illimité)" type="number" min={1} value={f.capacity} onChange={set('capacity')} /><TextField label="Clôture des inscriptions" type="datetime-local" value={f.registration_deadline} onChange={set('registration_deadline')} />
        </div>
      </div>
    </Modal>
  );
}

export function EventDetail() {
  const { id } = useParams();
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['event', id], queryFn: () => api.get(`/events/${id}`) });
  const [scan, setScan] = useState('');
  const [scanRes, setScanRes] = useState<any>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['event', id] }); qc.invalidateQueries({ queryKey: ['events'] }); };
  const reg = useMutation({ mutationFn: () => api.post(`/events/${id}/register`), onSuccess: () => { toast('Inscription confirmée', 'success'); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  const unreg = useMutation({ mutationFn: () => api.post(`/events/${id}/cancel-registration`), onSuccess: () => { toast('Inscription annulée', 'success'); refresh(); } });
  const cancel = useMutation({ mutationFn: () => api.post(`/events/${id}/cancel`), onSuccess: () => { toast('Événement annulé — les inscrits sont prévenus', 'success'); refresh(); } });
  const checkin = useMutation({ mutationFn: () => api.post(`/events/${id}/check-in`, { ticket_code: scan.replace(/^UCEVT:\d+:/, '') }), onSuccess: (r) => { setScanRes(r); setScan(''); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const e = q.data;
  const full = e.capacity && e.registered >= e.capacity && e.my_status !== 'registered';
  const closed = e.registration_deadline && new Date(e.registration_deadline) < new Date();
  const over = new Date(e.ends_at) < new Date();
  return (
    <div className="stack" style={{ ['--gap' as any]: '22px', maxWidth: 860 }}>
      <Link to="/evenements" className="small"><I.chevL size={12} /> Tous les événements</Link>
      <div className="row wrap"><Badge kind="accent">{KINDS[e.kind]}</Badge>{e.status === 'cancelled' && <Badge kind="danger">Annulé</Badge>}{over && <Badge>Terminé</Badge>}</div>
      <h1>{e.title}</h1>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="stack"><p style={{ whiteSpace: 'pre-wrap' }}>{e.description}</p>
          <div className="small muted stack" style={{ ['--gap' as any]: '6px' }}><span><I.clock size={14} style={{ verticalAlign: -2 }} /> {fmtDateTime(e.starts_at)} → {fmtDateTime(e.ends_at)}</span><span><I.pin size={14} style={{ verticalAlign: -2 }} /> {e.location}</span><span><I.users size={14} style={{ verticalAlign: -2 }} /> Organisé par {e.organizer_name}</span>{e.registration_deadline && <span>Inscriptions jusqu’au {fmtDateTime(e.registration_deadline)}</span>}</div></div>
        <div className="card stack">
          {e.capacity && <><Progress value={(e.registered / e.capacity) * 100} label="Places occupées" /><div className="small muted">{e.registered}/{e.capacity} places occupées</div></>}
          {e.my_status === 'registered' ? <>
            <div className="alert success">Vous êtes inscrit·e.</div>
            <div className="ticket"><img src={`/api/events/${e.id}/ticket.svg`} alt="QR code de votre billet" width={160} height={160} /><div className="mono">{e.my_ticket}</div><span className="small faint">À présenter à l’entrée</span></div>
            {!over && <Button variant="ghost" onClick={() => unreg.mutate()}>Annuler mon inscription</Button>}
          </> : e.status === 'cancelled' || over ? null : full ? <div className="alert warning">Événement complet.</div> : closed ? <div className="alert warning">Les inscriptions sont closes.</div> : <Button variant="primary" size="lg" loading={reg.isPending} onClick={() => reg.mutate()}>S’inscrire</Button>}
        </div>
      </div>
      {e.isOrganizer && (
        <section className="stack">
          <h3>Gestion de l’événement</h3>
          {e.status !== 'cancelled' && !over && <div className="card stack"><div className="eyebrow">Contrôle d’accès</div><div className="row"><input className="input" aria-label="Code du billet" placeholder="Code du billet (ex. EV3-ABC123) ou contenu du QR" value={scan} onChange={(ev) => setScan(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && scan && checkin.mutate()} /><Button variant="primary" loading={checkin.isPending} disabled={!scan} onClick={() => checkin.mutate()}>Valider</Button></div>
            {scanRes && <div className={`alert ${scanRes.valid ? (scanRes.already ? 'warning' : 'success') : 'error'}`}>{scanRes.valid ? `${scanRes.participant} — ${scanRes.already ? 'déjà enregistré·e' : 'entrée validée'}` : scanRes.reason}</div>}</div>}
          <div className="table-wrap"><table className="table"><thead><tr><th>Participant</th><th>Matricule</th><th>Inscrit le</th><th>Statut</th></tr></thead><tbody>{e.participants.map((p: any, i: number) => <tr key={i}><td>{p.first_name} {p.last_name}</td><td className="mono">{p.matricule}</td><td>{fmtDate(p.registered_at)}</td><td><Badge kind={p.status === 'attended' ? 'success' : p.status === 'cancelled' ? 'danger' : undefined}>{{ registered: 'Inscrit', attended: 'Présent', cancelled: 'Annulé' }[p.status as string]}</Badge></td></tr>)}</tbody></table></div>
          {e.status !== 'cancelled' && <div><Button variant="danger" onClick={() => confirm('Annuler l’événement ? Tous les inscrits seront prévenus.') && cancel.mutate()}>Annuler l’événement</Button></div>}
        </section>)}
    </div>
  );
}
