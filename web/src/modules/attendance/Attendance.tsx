import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDateTime, fmtTime } from '../../lib/api';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Progress, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const STATUS: Record<string, { label: string; kind?: any }> = { present: { label: 'Présent', kind: 'success' }, late: { label: 'En retard', kind: 'warning' }, absent: { label: 'Absent', kind: 'danger' }, excused: { label: 'Excusé', kind: 'accent' } };

/** Identifiant d'appareil stable (non personnel), pour détecter plusieurs comptes sur un même appareil. */
function deviceId() {
  try { let d = localStorage.getItem('uc-device'); if (!d) { d = crypto.randomUUID(); localStorage.setItem('uc-device', d); } return d; } catch { return `session-${Math.random().toString(36).slice(2, 12)}`; }
}

// ───────────────────────── Étudiant ─────────────────────────
export function StudentAttendance() {
  const qc = useQueryClient(); const toast = useToast();
  const me = useQuery({ queryKey: ['attendance-me'], queryFn: () => api.get('/attendance/me') });
  const [active, setActive] = useState<any>(null);
  const [code, setCode] = useState(''); const [pin, setPin] = useState('');
  const submit = useMutation({
    mutationFn: () => api.post('/attendance/check-in', { session_id: active.id, code: code.trim().toUpperCase(), pin: pin || undefined, device_id: deviceId() }),
    onSuccess: (r) => { toast(r.already ? 'Présence déjà enregistrée' : `Présence validée${r.status === 'late' ? ' (en retard)' : ''}`, 'success'); setActive(null); setCode(''); setPin(''); qc.invalidateQueries({ queryKey: ['attendance-me'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  if (me.isLoading) return <ListSkeleton />;
  if (me.error) return <ErrorBox error={me.error} />;
  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      <PageHead eyebrow="UniPrésence" title="Mes présences" subtitle="Validez votre présence pendant la séance avec le code affiché par l’enseignant." />
      <section>
        <h3 style={{ marginBottom: 12 }}>Séances ouvertes</h3>
        {me.data.open.length === 0 ? <Empty title="Aucune séance ouverte" icon={<I.qr size={36} />}>Quand votre enseignant ouvrira une séance, elle apparaîtra ici.</Empty> : me.data.open.map((s: any) => (
          <div key={s.id} className="card row spread" style={{ borderLeft: '3px solid var(--success-500)' }}><div><strong>{s.title}</strong><div className="small muted">Jusqu’à {fmtTime(s.closes_at)}</div></div><Button variant="primary" data-uni="attendance-checkin" onClick={() => setActive(s)}><I.qr /> Valider ma présence</Button></div>))}
        <p className="small faint" style={{ marginTop: 10 }}>Le code est lié à votre groupe et change toutes les quelques secondes : recopiez celui qui est affiché au tableau, pas une capture d’écran.</p>
      </section>
      <section className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card"><h4 style={{ marginBottom: 14 }}>Assiduité par matière</h4>
          {me.data.bySubject.length === 0 ? <p className="muted small">Aucune donnée pour l’instant.</p> : <div className="stack">{me.data.bySubject.map((s: any) => <div key={s.subject}><div className="row spread small"><strong>{s.subject}</strong><span>{s.present}/{s.total} · {s.rate}%</span></div><Progress label="Taux de présence" value={s.rate} kind={s.rate < 70 ? 'warning' : 'success'} /></div>)}</div>}</div>
        <div className="card"><h4 style={{ marginBottom: 6 }}>Historique</h4>
          <div className="divider-list">{me.data.history.slice(0, 12).map((h: any, i: number) => <div key={i} className="list-row"><div className="grow"><strong>{h.title}</strong><div className="small muted">{fmtDateTime(h.opens_at)}</div></div><Badge kind={STATUS[h.status].kind}>{STATUS[h.status].label}</Badge></div>)}</div>
          {me.data.history.length === 0 && <p className="muted small">Aucune séance enregistrée.</p>}</div>
      </section>
      {active && (
        <Modal title="Valider ma présence" onClose={() => setActive(null)} footer={<><Button variant="ghost" onClick={() => setActive(null)}>Annuler</Button><Button variant="primary" loading={submit.isPending} disabled={code.length !== 6 || (active.require_pin && !pin)} onClick={() => submit.mutate()}>Valider</Button></>}>
          <div className="stack">
            <p className="muted">{active.title}</p>
            <TextField label="Code affiché (6 caractères)" value={code} maxLength={6} autoFocus autoCapitalize="characters" onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} style={{ fontFamily: 'var(--font-mono)', fontSize: '1.4rem', letterSpacing: '0.3em', textAlign: 'center' }} />
            {active.require_pin ? <TextField label="Code oral annoncé par l’enseignant" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} /> : null}
          </div>
        </Modal>)}
    </div>
  );
}

// ───────────────────────── Enseignant ─────────────────────────
export function TeacherAttendance() {
  const nav = useNavigate(); const toast = useToast(); const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ['att-sessions'], queryFn: () => api.get('/attendance/sessions') });
  const options = useQuery({ queryKey: ['att-options'], queryFn: () => api.get('/attendance/options') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ timetable_entry_id: '', duration_minutes: 15, rotation_seconds: 20, require_pin: false });
  const create = useMutation({ mutationFn: () => api.post('/attendance/sessions', { ...f, timetable_entry_id: Number(f.timetable_entry_id) || null }), onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['att-sessions'] }); nav(`/presence/enseignant/${r.id}`); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniPrésence" title="Séances de présence" actions={<Button variant="primary" onClick={() => setOpen(true)}><I.plus /> Ouvrir une séance</Button>} />
      {sessions.isLoading ? <ListSkeleton /> : sessions.error ? <ErrorBox error={sessions.error} /> : sessions.data.length === 0 ? <Empty title="Aucune séance" icon={<I.qr size={36} />}>Ouvrez une séance au début de votre cours pour afficher le QR code aux étudiants.</Empty> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Séance</th><th>Groupe</th><th>Ouverte</th><th>Présents</th><th>Statut</th></tr></thead>
          <tbody>{sessions.data.map((s: any) => <tr key={s.id}><td><Link to={`/presence/enseignant/${s.id}`}><strong>{s.title}</strong></Link></td><td>{s.program_code} {s.level_code} · {s.group_name}</td><td>{fmtDateTime(s.opens_at)}</td><td>{s.present_count}/{s.expected_count}{s.flagged_count > 0 && <> <Badge kind="warning">{s.flagged_count} suspect{s.flagged_count > 1 ? 's' : ''}</Badge></>}</td><td><Badge kind={s.status === 'open' ? 'success' : undefined} dot={s.status === 'open'}>{s.status === 'open' ? 'Ouverte' : 'Close'}</Badge></td></tr>)}</tbody></table></div>)}
      {open && (
        <Modal title="Ouvrir une séance" onClose={() => setOpen(false)} footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Annuler</Button><Button variant="primary" loading={create.isPending} disabled={!f.timetable_entry_id} onClick={() => create.mutate()}>Ouvrir</Button></>}>
          <div className="stack">
            <Field label="Créneau de votre emploi du temps">{(id) => <select id={id} className="select" value={f.timetable_entry_id} onChange={(e) => setF({ ...f, timetable_entry_id: e.target.value })}><option value="">Choisir…</option>{options.data?.upcoming.map((u: any) => <option key={u.id} value={u.id}>{u.kind} {u.subject_name} — {u.group_name} — {fmtDateTime(u.starts_at)}</option>)}</select>}</Field>
            {options.data?.upcoming.length === 0 && <div className="alert warning">Aucun créneau à proximité dans votre planning.</div>}
            <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Durée d’ouverture (min)" type="number" min={2} max={240} value={f.duration_minutes} onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) })} /><TextField label="Renouvellement du code (s)" type="number" min={10} max={120} value={f.rotation_seconds} onChange={(e) => setF({ ...f, rotation_seconds: Number(e.target.value) })} /></div>
            <label className="check"><input type="checkbox" checked={f.require_pin} onChange={(e) => setF({ ...f, require_pin: e.target.checked })} /> Exiger aussi un code oral (contrôle de présence physique)</label>
          </div>
        </Modal>)}
    </div>
  );
}

export function SessionControl() {
  const { id } = useParams(); const toast = useToast(); const qc = useQueryClient();
  const s = useQuery({ queryKey: ['att-session', id], queryFn: () => api.get(`/attendance/sessions/${id}`), refetchInterval: 5000 });
  const open = s.data?.status === 'open';
  const code = useQuery({ queryKey: ['att-code', id], queryFn: () => api.get(`/attendance/sessions/${id}/code`), enabled: open, refetchInterval: (q) => Math.max(1000, ((q.state.data?.expiresIn ?? 5) * 1000) - 300) });
  const [correcting, setCorrecting] = useState<any>(null);
  const close = useMutation({ mutationFn: () => api.post(`/attendance/sessions/${id}/close`), onSuccess: () => { toast('Séance clôturée, absences enregistrées', 'success'); qc.invalidateQueries({ queryKey: ['att-session', id] }); } });
  if (s.isLoading) return <ListSkeleton />;
  if (s.error) return <ErrorBox error={s.error} />;
  const d = s.data;
  const present = d.roster.filter((r: any) => ['present', 'late'].includes(r.record?.status)).length;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniPrésence" title={d.title} subtitle={`Ouverte ${fmtDateTime(d.opens_at)} · ferme à ${fmtTime(d.closes_at)}`}
        actions={<><a className="btn btn-secondary" href={`/api/attendance/sessions/${id}/export.csv`}><I.download /> Export CSV</a>{open && <Button variant="danger" onClick={() => confirm('Clôturer la séance ? Les non-validés seront marqués absents.') && close.mutate()}>Clôturer</Button>}</>} />
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        {open ? (
          <div className="card att-code" style={{ textAlign: 'center' }}>
            {code.data?.qrSvg ? <div style={{ width: 260, margin: '0 auto' }} dangerouslySetInnerHTML={{ __html: code.data.qrSvg }} role="img" aria-label="QR code de présence" /> : <div className="skeleton" style={{ width: 260, height: 260, margin: '0 auto' }} />}
            <div className="mono" style={{ fontSize: '2.6rem', fontWeight: 600, letterSpacing: '0.25em', margin: '12px 0 4px' }}>{code.data?.code ?? '······'}</div>
            <div className="small muted">Le code change toutes les {d.rotation_seconds} secondes</div>
            {d.require_pin ? <div className="alert info" style={{ marginTop: 12, justifyContent: 'center' }}>Code oral à annoncer : <strong className="mono">{code.data?.pin}</strong></div> : null}
          </div>
        ) : <div className="card"><Empty title="Séance close" icon={<I.lock size={32} />}>Vous pouvez encore corriger les présences avec une justification.</Empty></div>}
        <div className="card"><div className="row spread"><h4>Présents</h4><strong style={{ fontSize: '1.6rem' }}>{present}<span className="muted" style={{ fontSize: '1rem' }}> / {d.roster.length}</span></strong></div><div style={{ margin: '10px 0' }}><Progress label="Taux de présence" value={d.roster.length ? (present / d.roster.length) * 100 : 0} kind="success" /></div>
          <p className="small faint">Un QR code seul ne prouve pas la présence physique : activez le code oral et surveillez les comptes signalés.</p></div>
      </div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Étudiant</th><th>Matricule</th><th>Statut</th><th>Horodatage</th><th /></tr></thead>
        <tbody>{d.roster.map((r: any) => (
          <tr key={r.id}><td><strong>{r.last_name} {r.first_name}</strong></td><td className="mono">{r.matricule}</td>
            <td>{r.record ? <><Badge kind={STATUS[r.record.status].kind}>{STATUS[r.record.status].label}</Badge>{r.record.flagged ? <> <Badge kind="warning" dot>Suspect</Badge></> : null}{r.record.corrected_by ? <> <span className="small faint" title={r.record.correction_reason}>(corrigé)</span></> : null}</> : <span className="faint">—</span>}</td>
            <td className="mono small">{r.record ? fmtTime(r.record.checked_at) : ''}</td><td><Button size="sm" variant="ghost" onClick={() => setCorrecting(r)}>Corriger</Button></td></tr>))}</tbody></table></div>
      {correcting && <CorrectModal sessionId={d.id} row={correcting} onClose={() => setCorrecting(null)} />}
    </div>
  );
}

function CorrectModal({ sessionId, row, onClose }: { sessionId: number; row: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [status, setStatus] = useState(row.record?.status ?? 'present'); const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api.put(`/attendance/sessions/${sessionId}/students/${row.id}`, { status, reason }), onSuccess: () => { toast('Présence corrigée et tracée', 'success'); qc.invalidateQueries({ queryKey: ['att-session'] }); onClose(); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title={`Corriger — ${row.first_name} ${row.last_name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>Enregistrer</Button></>}>
      <div className="stack"><Field label="Statut">{(id) => <select id={id} className="select" value={status} onChange={(e) => setStatus(e.target.value)}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>}</Field>
        <Field label="Justification (obligatoire, conservée dans l’audit)">{(id) => <textarea id={id} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></div>
    </Modal>
  );
}
