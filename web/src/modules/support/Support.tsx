import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDateTime, relative, fileUrl, fmtSize } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, PageHead, Tabs, TextField, STATUS_LABEL, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const sKind = (s: string) => (s === 'resolved' || s === 'closed' ? 'success' : s === 'waiting' ? 'warning' : s === 'new' ? undefined : 'accent') as any;
const PRIORITY: Record<string, any> = { basse: undefined, normale: undefined, haute: 'warning', urgente: 'danger' };

export function SupportHome({ staff }: { staff?: boolean }) {
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const [box, setBox] = useState<'mine' | 'service'>(staff ? 'service' : 'mine');
  const list = useQuery({ queryKey: ['tickets', box, status], queryFn: () => api.get(`/support?box=${box}${status ? `&status=${status}` : ''}`) });
  const stats = useQuery({ queryKey: ['ticket-stats'], queryFn: () => api.get('/support/stats/overview'), enabled: can('support.handle') || can('support.supervise') });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow={staff ? 'Gestion des services' : 'UniSupport'} title={staff ? 'Demandes à traiter' : 'Assistance administrative'} subtitle={staff ? 'Demandes de vos services, avec priorités et délais.' : 'Attestations, relevés, inscriptions, accès : suivez toutes vos demandes.'}
        actions={<Link to="/support/nouveau" className="btn btn-primary" data-uni="support-new"><I.plus /> Nouvelle demande</Link>} />
      {staff && stats.data && (
        <div className="grid cols-4"><div className="card"><div className="eyebrow">Ouvertes</div><div className="stat">{stats.data.byStatus.filter((s: any) => !['resolved', 'closed'].includes(s.status)).reduce((a: number, s: any) => a + s.n, 0)}</div></div><div className="card"><div className="eyebrow">En retard</div><div className="stat" style={{ color: stats.data.overdue ? 'var(--danger-500)' : undefined }}>{stats.data.overdue}</div></div><div className="card"><div className="eyebrow">Satisfaction</div><div className="stat">{stats.data.avgRating ?? '—'}{stats.data.avgRating && <small>/5</small>}</div></div><div className="card"><div className="eyebrow">Services</div><div className="small" style={{ marginTop: 6 }}>{stats.data.byService.map((s: any) => <div key={s.name} className="row spread"><span>{s.name}</span><strong>{s.open}/{s.total}</strong></div>)}</div></div></div>)}
      <div className="row wrap spread">
        {(can('support.handle') || can('support.supervise')) ? <Tabs value={box} onChange={setBox} items={[{ id: 'mine', label: 'Mes demandes' }, { id: 'service', label: 'Demandes de mon service' }]} /> : <span />}
        <select className="select" style={{ width: 220 }} aria-label="Statut" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tous les statuts</option>{['new', 'received', 'in_progress', 'waiting', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0 ? <Empty title="Aucune demande" icon={<I.lifebuoy size={36} />} action={!staff ? <Link className="btn btn-primary" to="/support/nouveau"><I.plus /> Créer une demande</Link> : undefined}>Créez une demande pour contacter un service.</Empty> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>N°</th><th>Objet</th><th>Service</th>{box === 'service' && <th>Demandeur</th>}<th>Statut</th><th>Échéance</th></tr></thead>
          <tbody>{list.data.map((t: any) => <tr key={t.id}><td className="mono">{t.number}</td><td><Link to={`/support/${t.id}`}><strong>{t.subject}</strong></Link>{t.escalated ? <> <Badge kind="danger">Escaladée</Badge></> : null}</td><td className="muted">{t.service_name}</td>{box === 'service' && <td>{t.requester_name}</td>}<td><Badge kind={sKind(t.status)} dot>{STATUS_LABEL[t.status]}</Badge> {PRIORITY[t.priority] && <Badge kind={PRIORITY[t.priority]}>{t.priority}</Badge>}</td><td style={{ color: t.overdue ? 'var(--danger-500)' : undefined }}>{t.status === 'resolved' || t.status === 'closed' ? '—' : relative(t.due_at)}{t.overdue ? ' · en retard' : ''}</td></tr>)}</tbody></table></div>)}
    </div>
  );
}

export function NewTicket() {
  const nav = useNavigate(); const toast = useToast(); const [params] = useSearchParams();
  const services = useQuery({ queryKey: ['support-services'], queryFn: () => api.get('/support/services') });
  const [f, setF] = useState({ service_id: params.get('service') ?? '', subject: (params.get('subject') ?? '').slice(0, 120), description: (params.get('description') ?? '').slice(0, 1000), priority: 'normale' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<Record<string, string>>({});
  async function submit() {
    setBusy(true); setErr({});
    try {
      const up = file ? await api.upload(file, 'support') : null;
      const r = await api.post('/support', { ...f, service_id: Number(f.service_id), file_id: up?.id ?? null });
      toast(`Demande ${r.number} créée`, 'success'); nav(`/support/${r.id}`);
    } catch (e: any) { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  const svc = services.data?.find((s: any) => String(s.id) === String(f.service_id));
  return (
    <div className="stack" style={{ maxWidth: 680, ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniSupport" title="Nouvelle demande" />
      <div className="card stack">
        <Field label="Service concerné" error={err.service_id}>{(id) => <select id={id} className="select" value={f.service_id} onChange={(e) => setF({ ...f, service_id: e.target.value })}><option value="">Choisir…</option>{services.data?.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field>
        {svc && <div className="alert info small">{svc.description} {svc.hours && <>· {svc.hours}</>} · Délai cible : {svc.sla_hours} h</div>}
        <TextField label="Objet" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} error={err.subject} />
        <Field label="Description détaillée" error={err.description}>{(id) => <textarea id={id} className="textarea" style={{ minHeight: 140 }} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Priorité">{(id) => <select id={id} className="select" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="basse">Basse</option><option value="normale">Normale</option><option value="haute">Haute</option></select>}</Field>
        <FilePicker onPick={setFile} label="Joindre un document" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.zip" />
        <div><Button variant="primary" size="lg" loading={busy} disabled={!f.service_id || f.subject.trim().length < 4 || f.description.trim().length < 10} onClick={submit}>Envoyer ma demande</Button></div>
      </div>
    </div>
  );
}

export function TicketDetail() {
  const { id } = useParams(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['ticket', id], queryFn: () => api.get(`/support/${id}`), refetchInterval: 30_000 });
  const [body, setBody] = useState(''); const [internal, setInternal] = useState(false); const [file, setFile] = useState<File | null>(null);
  const [rating, setRating] = useState(0); const [comment, setComment] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: ['ticket', id] }); qc.invalidateQueries({ queryKey: ['tickets'] }); };
  const reply = useMutation({ mutationFn: async () => { const up = file ? await api.upload(file, 'support') : null; return api.post(`/support/${id}/messages`, { body, internal, file_id: up?.id ?? null }); }, onSuccess: () => { setBody(''); setFile(null); setInternal(false); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  const patch = useMutation({ mutationFn: (b: any) => api.patch(`/support/${id}`, b), onSuccess: () => { toast('Demande mise à jour', 'success'); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  const rate = useMutation({ mutationFn: () => api.post(`/support/${id}/rate`, { rating, comment }), onSuccess: () => { toast('Merci pour votre évaluation', 'success'); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton rows={3} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const t = q.data;
  const closed = t.status === 'closed';
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <Link to={t.isStaff ? '/admin/gestion' : '/support'} className="small"><I.chevL size={12} /> Retour</Link>
      <div className="row wrap spread"><div><span className="eyebrow mono">{t.number}</span><h1 style={{ fontSize: '1.8rem' }}>{t.subject}</h1><div className="small muted">{t.service_name} · créée {relative(t.created_at)} · {t.requester_name}{t.matricule ? ` (${t.matricule})` : ''}</div></div><div className="row"><Badge kind={sKind(t.status)} dot>{STATUS_LABEL[t.status]}</Badge>{PRIORITY[t.priority] && <Badge kind={PRIORITY[t.priority]}>{t.priority}</Badge>}{t.escalated ? <Badge kind="danger">Escaladée</Badge> : null}</div></div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 300px', alignItems: 'start' }}>
        <div className="stack">
          <div className="card"><div className="eyebrow" style={{ marginBottom: 6 }}>Demande initiale</div><p style={{ whiteSpace: 'pre-wrap' }}>{t.description}</p></div>
          {t.messages.map((m: any) => <div key={m.id} className="card" style={{ background: m.internal ? 'var(--warning-100)' : undefined, borderColor: m.author_id === t.requester_id ? undefined : 'var(--accent-100)' }}><div className="row spread small" style={{ marginBottom: 6 }}><strong>{m.author_name}{m.internal && <Badge kind="warning"> note interne</Badge>}</strong><span className="faint">{fmtDateTime(m.created_at)}</span></div><p style={{ whiteSpace: 'pre-wrap' }}>{m.body}</p>{m.file_id && <a className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} href={fileUrl(m.file_id)}><I.download size={15} /> {m.file_name} ({fmtSize(m.file_size)})</a>}</div>)}
          {!closed && <div className="card stack"><Field label={t.status === 'waiting' && !t.isStaff ? 'Votre réponse (le service attend vos informations)' : 'Ajouter un message'}>{(fid) => <textarea id={fid} className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />}</Field><div className="row wrap spread"><div className="row"><FilePicker onPick={setFile} label="Joindre" />{t.isStaff && <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Note interne</label>}</div><Button variant="primary" loading={reply.isPending} disabled={!body.trim()} onClick={() => reply.mutate()}>Envoyer</Button></div></div>}
          {['resolved', 'closed'].includes(t.status) && !t.isStaff && !t.rating && <div className="card stack"><h4>Évaluer le traitement</h4><div className="row" role="radiogroup" aria-label="Note sur 5">{[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={rating === n} className="btn btn-ghost btn-icon" onClick={() => setRating(n)} aria-label={`${n} sur 5`}><I.star size={24} style={{ fill: n <= rating ? 'var(--warning-500)' : 'none', color: n <= rating ? 'var(--warning-500)' : undefined }} /></button>)}</div><Field label="Commentaire (facultatif)">{(fid) => <textarea id={fid} className="textarea" style={{ minHeight: 64 }} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field><div><Button variant="primary" disabled={!rating} loading={rate.isPending} onClick={() => rate.mutate()}>Envoyer mon évaluation</Button></div></div>}
          {t.rating && <div className="alert success">Évaluation : {t.rating}/5{t.rating_comment ? ` — ${t.rating_comment}` : ''}</div>}
        </div>
        <aside className="stack">
          <div className="card stack" style={{ ['--gap' as any]: '10px' }}><div className="eyebrow">Suivi</div><div className="small">Échéance : <strong>{fmtDateTime(t.due_at)}</strong></div>{t.assignee_name && <div className="small">Responsable : <strong>{t.assignee_name}</strong></div>}</div>
          {t.canManage && !closed && (
            <div className="card stack"><div className="eyebrow">Traitement</div>
              <Field label="Statut">{(id) => <select id={id} className="select" value={t.status} onChange={(e) => patch.mutate({ status: e.target.value })}>{['new', 'received', 'in_progress', 'waiting', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>}</Field>
              <Field label="Priorité">{(id) => <select id={id} className="select" value={t.priority} onChange={(e) => patch.mutate({ priority: e.target.value })}>{['basse', 'normale', 'haute', 'urgente'].map((s) => <option key={s}>{s}</option>)}</select>}</Field>
              <Button onClick={() => confirm('Escalader cette demande ?') && patch.mutate({ escalate: true })}>Escalader</Button></div>)}
          {t.isStaff && t.events.length > 0 && <div className="card"><div className="eyebrow" style={{ marginBottom: 8 }}>Journal</div>{t.events.map((e: any, i: number) => <div key={i} className="small" style={{ marginBottom: 6 }}><strong>{e.action}</strong>{e.details ? ` · ${e.details}` : ''}<div className="faint">{e.actor} · {relative(e.at)}</div></div>)}</div>}
        </aside>
      </div>
    </div>
  );
}
