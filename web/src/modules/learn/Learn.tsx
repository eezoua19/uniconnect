import { useState, type FormEvent } from 'react';
import { viewClick } from '../../components/fileStore';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, fmtDate, fmtDateTime, fmtSize, fileUrl, safeHref } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useOnline } from '../../lib/offline';
import { queueSubmission, removePending, usePendingSubmissions } from '../../lib/offlineSubmit';
import { Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, Modal, PageHead, Progress, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const KINDS: Record<string, string> = { cours: 'Cours', td: 'TD', tp: 'TP', corrige: 'Corrigé', support: 'Support', lien: 'Lien' };

// ───────────────────────── Liste des cours + bibliothèque ─────────────────────────
/** Une teinte stable par matière (même code = même couleur partout) : repère visuel, jamais une information. */
const HUES = ['teal', 'amber', 'blue', 'rose', 'green', 'slate'] as const;
function hueOf(code?: string) { let h = 0; for (const ch of code ?? '') h = (h * 31 + ch.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; }

export function LearnHome() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'courses' | 'library' | 'assignments'>('courses');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniLearn" title="Cours et ressources" subtitle="Supports, exercices et devoirs de votre promotion."
        actions={can('learn.publish') && <Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Nouveau cours</Button>} />
      <div className="row wrap spread" data-uni="learn-courses">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'courses', label: 'Cours' }, { id: 'library', label: 'Bibliothèque' }, { id: 'assignments', label: 'Devoirs' }]} />
        {tab !== 'assignments' && <input className="input" style={{ maxWidth: 320 }} placeholder="Rechercher…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      {tab === 'courses' && <CourseList q={q} />}
      {tab === 'library' && <Library q={q} />}
      {tab === 'assignments' && <AssignmentList />}
      {creating && <CourseForm onClose={() => setCreating(false)} />}
    </div>
  );
}

function CourseList({ q }: { q: string }) {
  const { me, can } = useAuth();
  const courses = useQuery({ queryKey: ['courses', q], queryFn: () => api.get(`/learn/courses${qs({ q })}`), placeholderData: (p) => p });
  const recs = useQuery({ queryKey: ['learn-recs'], queryFn: () => api.get('/learn/recommendations'), enabled: me!.roles.includes('student') });
  if (courses.isLoading) return <ListSkeleton />;
  if (courses.error) return <ErrorBox error={courses.error} retry={() => courses.refetch()} />;
  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      {!!recs.data?.length && !q && (
        <div className="panel-tinted">
          <div className="eyebrow" style={{ marginBottom: 10 }}>Recommandé pour vous</div>
          <div className="grid cols-3" style={{ ['--gap' as any]: '12px' }}>
            {recs.data.slice(0, 3).map((r: any) => (
              <Link key={r.id} to={`/learn/cours/${r.course_id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                <strong>{r.title}</strong><div className="small muted">{r.subject_name} — {r.reason}</div>
              </Link>))}
          </div>
        </div>
      )}
      {courses.data.length === 0 ? <Empty title="Aucun cours" icon={<I.book size={36} />}>{can('learn.publish') ? 'Créez votre premier cours pour le publier à vos étudiants.' : 'Aucun cours n’est publié pour votre promotion pour le moment.'}</Empty> : (
        <div className="grid cols-2 stagger">
          {courses.data.map((c: any) => (
            <Link key={c.id} to={`/learn/cours/${c.id}`} className="card interactive course-card" data-hue={hueOf(c.subject_code)} style={{ color: 'inherit', textDecoration: 'none' }}>
              <div className="row spread"><span className="course-chip">{c.subject_code}</span>{c.status === 'draft' && <Badge kind="warning">Brouillon</Badge>}</div>
              <h4 style={{ margin: '6px 0' }}>{c.title}</h4>
              <p className="small muted" style={{ marginBottom: 14 }}>{c.teacher_name}</p>
              <div className="row small muted" style={{ ['--gap' as any]: '16px' }}>
                <span><I.file size={14} style={{ verticalAlign: -2 }} /> {c.resource_count} ressource{c.resource_count > 1 ? 's' : ''}</span>
                <span><I.edit size={14} style={{ verticalAlign: -2 }} /> {c.assignment_count} devoir{c.assignment_count > 1 ? 's' : ''}</span>
              </div>
              {c.assignment_count > 0 && !can('learn.publish') && (
                <div className="course-progress">
                  <div className="row spread small"><span className="muted">Devoirs rendus</span><strong className="tnum">{c.submitted_count} / {c.assignment_count}</strong></div>
                  <Progress value={(c.submitted_count / c.assignment_count) * 100} kind={c.submitted_count === c.assignment_count ? 'success' : undefined} label={`Devoirs rendus pour ${c.title}`} />
                  {c.next_due_at && <div className="small muted"><I.clock size={13} style={{ verticalAlign: -2 }} /> Prochaine échéance : {fmtDateTime(c.next_due_at)}</div>}
                </div>
              )}
            </Link>))}
        </div>
      )}
    </div>
  );
}

function Library({ q }: { q: string }) {
  const [kind, setKind] = useState('');
  const [fav, setFav] = useState(false);
  const qc = useQueryClient();
  const lib = useQuery({ queryKey: ['library', q, kind, fav], queryFn: () => api.get(`/learn/library${qs({ q, kind, favorites: fav ? 1 : '' })}`), placeholderData: (p) => p });
  const toggle = useMutation({ mutationFn: (r: any) => api.put(`/learn/resources/${r.id}/favorite`, { on: !r.favorite }), onSuccess: () => qc.invalidateQueries({ queryKey: ['library'] }) });
  return (
    <div className="stack">
      <div className="row wrap">
        <select className="select" style={{ width: 180 }} aria-label="Type de document" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Tous les types</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} /> Mes favoris</label>
      </div>
      {lib.isLoading ? <ListSkeleton /> : lib.error ? <ErrorBox error={lib.error} /> : lib.data.length === 0 ? <Empty title="Aucun document">Aucun résultat pour ces critères.</Empty> : (
        <div className="card divider-list" style={{ padding: '0 20px' }}>
          {lib.data.map((r: any) => (
            <div className="list-row" key={r.id}>
              <I.file className="faint" />
              <div className="grow"><Link to={`/learn/cours/${r.course_id}`}><strong>{r.title}</strong></Link><div className="small muted">{r.course_title} · {r.subject_name}{r.file_size ? ` · ${fmtSize(r.file_size)}` : ''}</div></div>
              <Badge>{KINDS[r.kind]}</Badge>
              <Button variant="ghost" size="sm" icon aria-label={r.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} aria-pressed={!!r.favorite} onClick={() => toggle.mutate(r)}><I.star style={{ fill: r.favorite ? 'var(--warning-500)' : 'none', color: r.favorite ? 'var(--warning-500)' : undefined }} /></Button>
            </div>))}
        </div>
      )}
    </div>
  );
}

function AssignmentList() {
  const { me } = useAuth();
  const list = useQuery({ queryKey: ['assignments'], queryFn: () => api.get('/learn/assignments') });
  if (list.isLoading) return <ListSkeleton />;
  if (list.error) return <ErrorBox error={list.error} />;
  const student = me!.roles.includes('student');
  if (!list.data.length) return <Empty title="Aucun devoir">Les devoirs de vos cours apparaîtront ici.</Empty>;
  return (
    <div className="table-wrap"><table className="table">
      <thead><tr><th>Devoir</th><th>Matière</th><th>Échéance</th><th>{student ? 'Statut' : 'Dépôts'}</th></tr></thead>
      <tbody>{list.data.map((a: any) => {
        const late = new Date(a.due_at) < new Date();
        return (
          <tr key={a.id}>
            <td><Link to={`/learn/devoirs/${a.id}`}><strong>{a.title}</strong></Link></td>
            <td className="muted">{a.subject_name}</td>
            <td className={late ? 'muted' : ''}>{fmtDateTime(a.due_at)}</td>
            <td>{student
              ? (a.submission_status === 'graded' ? <Badge kind="success">Noté {a.grade}/{a.max_points}</Badge> : a.submission_status ? <Badge kind="accent">Déposé{a.is_late ? ' (retard)' : ''}</Badge> : late ? <Badge kind="danger">Non rendu</Badge> : <Badge kind="warning">À faire</Badge>)
              : <span>{a.submission_count}/{a.expected_count} · {a.graded_count} corrigés</span>}</td>
          </tr>);
      })}</tbody>
    </table></div>
  );
}

// ───────────────────────── Création de cours ─────────────────────────
function CourseForm({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const subjects = useQuery({ queryKey: ['subjects'], queryFn: () => api.get('/learn/subjects') });
  const [f, setF] = useState({ subject_id: '', title: '', description: '', status: 'published' });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.post('/learn/courses', { ...f, subject_id: Number(f.subject_id) }),
    onSuccess: (c) => { toast('Cours créé', 'success'); onClose(); nav(`/learn/cours/${c.id}`); },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  return (
    <Modal title="Nouveau cours" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Créer</Button></>}>
      <div className="stack">
        <Field label="Matière" error={err.subject_id}>{(id, a) => <select id={id} className="select" {...a} value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })}><option value="">Choisir…</option>{subjects.data?.map((s: any) => <option key={s.id} value={s.id}>{s.name}{s.program_code ? ` — ${s.program_code} ${s.level_code}` : ''}</option>)}</select>}</Field>
        <TextField label="Titre" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} error={err.title} />
        <Field label="Description">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Visibilité">{(id) => <select id={id} className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="published">Publié immédiatement</option><option value="draft">Brouillon (invisible des étudiants)</option></select>}</Field>
      </div>
    </Modal>
  );
}

// ───────────────────────── Détail d’un cours ─────────────────────────
export function CourseDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const course = useQuery({ queryKey: ['course', id], queryFn: () => api.get(`/learn/courses/${id}`) });
  const [addRes, setAddRes] = useState<{ replaces?: any } | null>(null);
  const [addAsg, setAddAsg] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const fav = useMutation({ mutationFn: (r: any) => api.put(`/learn/resources/${r.id}/favorite`, { on: !r.favorite }), onSuccess: () => qc.invalidateQueries({ queryKey: ['course', id] }) });
  const remove = useMutation({ mutationFn: (rid: number) => api.del(`/learn/resources/${rid}`), onSuccess: () => { toast('Ressource retirée', 'success'); qc.invalidateQueries({ queryKey: ['course', id] }); } });

  if (course.isLoading) return <ListSkeleton />;
  if (course.error) return <ErrorBox error={course.error} />;
  const c = course.data;
  const track = (r: any, action: 'view' | 'download') => api.post(`/learn/resources/${r.id}/track`, { action }).catch(() => {});

  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      <PageHead eyebrow={`${c.subject_code} · ${c.program_name} ${c.level_code}${c.group_name ? ' · ' + c.group_name : ''}`} title={c.title} subtitle={<>{c.teacher_name}{c.status !== 'published' && <> · <Badge kind="warning">{c.status === 'draft' ? 'Brouillon' : 'Archivé'}</Badge></>}</>}
        actions={c.canEdit && <><Button onClick={() => setAddRes({})}><I.upload /> Ajouter une ressource</Button><Button variant="primary" onClick={() => setAddAsg(true)}><I.plus /> Nouveau devoir</Button></>} />
      {c.description && <p className="muted">{c.description}</p>}

      <section>
        <h3 style={{ marginBottom: 14 }}>Ressources</h3>
        {c.resources.length === 0 ? <Empty title="Aucune ressource">{c.canEdit ? 'Ajoutez des supports, TD ou corrigés.' : 'L’enseignant n’a pas encore publié de ressource.'}</Empty> : (
          <div className="card divider-list" style={{ padding: '0 20px' }}>
            {c.resources.map((r: any) => (
              <div className="list-row" key={r.id} id={`r${r.id}`}>
                <I.file className="faint" />
                <div className="grow">
                  <strong>{r.title}</strong> {r.version > 1 && <Badge>v{r.version}</Badge>}
                  <div className="small muted">{KINDS[r.kind]}{r.file_name ? ` · ${r.file_name} (${fmtSize(r.file_size)})` : ''} · {fmtDate(r.created_at)}{c.canEdit && r.views != null ? ` · ${r.views} vues · ${r.downloads} téléch.` : ''}</div>
                  {r.description && <div className="small faint">{r.description}</div>}
                </div>
                {r.file_id && /pdf|image/.test(r.file_mime) && <Button size="sm" onClick={() => { track(r, 'view'); setPreview(r); }}><I.eye size={15} /> Aperçu</Button>}
                {r.file_id && r.downloadable && <a className="btn btn-secondary btn-sm" href={fileUrl(r.file_id)} onClick={() => track(r, 'download')}><I.download size={15} /> Télécharger</a>}
                {safeHref(r.url) && <a className="btn btn-secondary btn-sm" href={safeHref(r.url)} target="_blank" rel="noopener noreferrer" onClick={() => track(r, 'view')}><I.link size={15} /> Ouvrir</a>}
                {!c.canEdit && <Button variant="ghost" size="sm" icon aria-label="Favori" aria-pressed={!!r.favorite} onClick={() => fav.mutate(r)}><I.star style={{ fill: r.favorite ? 'var(--warning-500)' : 'none', color: r.favorite ? 'var(--warning-500)' : undefined }} /></Button>}
                {c.canEdit && <><Button variant="ghost" size="sm" onClick={() => setAddRes({ replaces: r })}>Nouvelle version</Button><Button variant="ghost" size="sm" icon aria-label="Retirer" onClick={() => confirm(`Retirer « ${r.title} » ?`) && remove.mutate(r.id)}><I.trash size={15} /></Button></>}
              </div>))}
          </div>
        )}
      </section>

      <section>
        <h3 style={{ marginBottom: 14 }}>Devoirs</h3>
        {c.assignments.length === 0 ? <p className="muted">Aucun devoir pour ce cours.</p> : (
          <div className="card divider-list" style={{ padding: '0 20px' }}>
            {c.assignments.map((a: any) => (
              <Link key={a.id} to={`/learn/devoirs/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                <div className="grow"><strong>{a.title}</strong><div className="small muted">À rendre avant le {fmtDateTime(a.due_at)} · /{a.max_points}</div></div>
                {c.canEdit ? <Badge>{a.submission_count} dépôt{a.submission_count > 1 ? 's' : ''}</Badge> : a.my_status ? <Badge kind="success" dot>{a.my_status === 'graded' ? 'Corrigé' : 'Déposé'}</Badge> : new Date(a.due_at) < new Date() ? <Badge kind="danger">Non rendu</Badge> : <Badge kind="warning" dot>À faire</Badge>}
              </Link>))}
          </div>
        )}
      </section>

      {addRes && <ResourceForm courseId={c.id} replaces={addRes.replaces} onClose={() => setAddRes(null)} />}
      {addAsg && <AssignmentForm courseId={c.id} onClose={() => setAddAsg(false)} />}
      {preview && (
        <Modal title={preview.title} wide onClose={() => setPreview(null)}>
          {preview.file_mime.startsWith('image') ? <img src={fileUrl(preview.file_id, true)} alt={preview.title} style={{ borderRadius: 8 }} /> : <iframe title={preview.title} src={fileUrl(preview.file_id, true)} style={{ width: '100%', height: '70vh', border: 0, borderRadius: 8 }} sandbox="" />}
        </Modal>
      )}
    </div>
  );
}

function ResourceForm({ courseId, replaces, onClose }: { courseId: number; replaces?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ kind: replaces?.kind ?? 'cours', title: replaces?.title ?? '', description: '', url: '', downloadable: true });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const up = file ? await api.upload(file, 'learn') : null;
      await api.post(`/learn/courses/${courseId}/resources`, { ...f, url: f.url || null, file_id: up?.id ?? null, replaces_id: replaces?.id ?? null });
      toast(replaces ? 'Nouvelle version publiée' : 'Ressource publiée — les étudiants sont notifiés', 'success');
      qc.invalidateQueries({ queryKey: ['course'] });
      onClose();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={replaces ? `Nouvelle version de « ${replaces.title} »` : 'Ajouter une ressource'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={busy} onClick={submit as any}>Publier</Button></>}>
      <form className="stack" onSubmit={submit}>
        {err && <div className="alert error" role="alert">{err}</div>}
        <Field label="Type">{(id) => <select id={id} className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <TextField label="Titre" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Field label="Description">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <div className="row wrap"><FilePicker accept=".pdf,.doc,.docx,.ppt,.pptx,.xlsx,.zip,.png,.jpg,.jpeg,.txt,.md" onPick={setFile} label="Choisir un fichier (PDF, Word, PowerPoint…)" /><span className="small faint">ou</span></div>
        <TextField label="Lien externe" type="url" placeholder="https://…" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        <label className="check"><input type="checkbox" checked={f.downloadable} onChange={(e) => setF({ ...f, downloadable: e.target.checked })} /> Autoriser le téléchargement</label>
      </form>
    </Modal>
  );
}

function AssignmentForm({ courseId, onClose }: { courseId: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ title: '', instructions: '', due_at: '', max_points: 20, allow_late: false });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.post(`/learn/courses/${courseId}/assignments`, { ...f, due_at: new Date(f.due_at).toISOString() }),
    onSuccess: () => { toast('Devoir publié — les étudiants sont notifiés', 'success'); qc.invalidateQueries({ queryKey: ['course'] }); onClose(); },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  return (
    <Modal title="Nouveau devoir" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={!f.title || !f.due_at} onClick={() => m.mutate()}>Publier</Button></>}>
      <div className="stack">
        <TextField label="Titre" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} error={err.title} />
        <Field label="Consignes">{(id) => <textarea id={id} className="textarea" value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <TextField label="Date limite" type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} error={err.due_at} />
          <TextField label="Barème (points)" type="number" min={1} value={f.max_points} onChange={(e) => setF({ ...f, max_points: Number(e.target.value) })} />
        </div>
        <label className="check"><input type="checkbox" checked={f.allow_late} onChange={(e) => setF({ ...f, allow_late: e.target.checked })} /> Accepter les dépôts après la date limite</label>
      </div>
    </Modal>
  );
}

// ───────────────────────── Détail d’un devoir : dépôt (étudiant) / correction (enseignant) ─────────────────────────
export function AssignmentDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['assignment', id], queryFn: () => api.get(`/learn/assignments/${id}`) });
  const [file, setFile] = useState<File | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [grading, setGrading] = useState<any>(null);
  const online = useOnline();
  const pending = usePendingSubmissions().filter((p) => String(p.assignmentId) === String(id));

  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const a = q.data;
  const late = new Date(a.due_at) < new Date();

  async function keepOffline(f: File) {
    const err = await queueSubmission(Number(id), a.title, f, comment);
    if (err) return toast(err, 'error');
    toast('Hors connexion : votre travail est gardé sur cet appareil et sera envoyé dès que le réseau revient.', 'success');
    setFile(null); setComment('');
  }
  async function submit() {
    if (!file) return toast('Choisissez un fichier à déposer', 'error');
    if (!online) return keepOffline(file);   // pas de réseau : on garde le travail et on l'enverra au retour de la connexion
    setBusy(true);
    try {
      const up = await api.upload(file, 'submission');
      await api.post(`/learn/assignments/${id}/submit`, { file_id: up.id, comment });
      toast('Travail déposé', 'success');
      window.dispatchEvent(new CustomEvent('uc:submitted'));   // Uni félicite l'étudiant
      setFile(null);
      qc.invalidateQueries({ queryKey: ['assignment', id] });
    } catch (e) {
      if (e instanceof TypeError) await keepOffline(file);   // le réseau a lâché pendant l'envoi : même traitement
      else toast(errMsg(e), 'error');
    } finally { setBusy(false); }
  }

  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      <PageHead eyebrow={a.course_title} title={a.title} subtitle={<>À rendre avant le <strong>{fmtDateTime(a.due_at)}</strong> · barème /{a.max_points} {late && <Badge kind="danger">Échéance dépassée</Badge>}</>} />
      {a.instructions && <div className="card"><h4 style={{ marginBottom: 8 }}>Consignes</h4><p style={{ whiteSpace: 'pre-wrap' }}>{a.instructions}</p></div>}

      {!a.isTeacher && (
        <div className="card">
          <h4 style={{ marginBottom: 12 }}>Mon dépôt</h4>
          {a.mine && (
            <div className="alert info" style={{ marginBottom: 14 }}>
              <div className="grow">Déposé le {fmtDateTime(a.mine.submitted_at)} · {a.mine.file_name}{a.mine.is_late ? ' · en retard' : ''}{a.mine.attempt > 1 ? ` · version ${a.mine.attempt}` : ''}</div>
              {a.mine.file_id && <a href={fileUrl(a.mine.file_id)} className="btn btn-secondary btn-sm">Télécharger</a>}
            </div>)}
          {pending.map((p) => (
            <div key={p.id} className={`alert ${p.error ? 'danger' : 'info'}`} role="status" style={{ marginBottom: 14 }}>
              <div className="grow">
                <strong>{p.error ? 'Envoi refusé' : 'En attente d’envoi'}</strong> · {p.file.name} · validé le {fmtDateTime(p.at)}
                {p.error ? <div className="small">{p.error} Le fichier reste ici : vous pouvez le récupérer, puis contacter votre enseignant.</div> : <div className="small">Il partira tout seul dès que le réseau revient.</div>}
              </div>
              {p.error && <Button variant="secondary" size="sm" onClick={() => { const u = URL.createObjectURL(p.file); const l = document.createElement('a'); l.href = u; l.download = p.file.name; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }}>Récupérer le fichier</Button>}
              <Button variant="ghost" size="sm" onClick={() => void removePending(p.id)}>{p.error ? 'Supprimer' : 'Annuler'}</Button>
            </div>))}
          {a.mine?.status === 'graded' ? (
            <div className="panel-tinted"><div className="eyebrow">Correction</div><div style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: 750 }}>{a.mine.grade}<span className="muted" style={{ fontSize: '1rem' }}> / {a.max_points}</span></div>{a.mine.feedback && <p style={{ marginTop: 8 }}>{a.mine.feedback}</p>}</div>
          ) : (late && !a.allow_late ? <p className="muted">Les dépôts sont clos pour ce devoir.</p> : (
            <div className="stack">
              <div className="row wrap"><FilePicker onPick={setFile} accept=".pdf,.doc,.docx,.ppt,.pptx,.zip,.png,.jpg,.jpeg,.txt" label={a.mine ? 'Remplacer mon fichier' : 'Choisir mon fichier'} /></div>
              <Field label="Commentaire (facultatif)">{(fid) => <textarea id={fid} className="textarea" value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
              {!online && <p className="small" role="status">Vous êtes hors connexion : votre travail sera gardé sur cet appareil et envoyé automatiquement dès que le réseau revient. L’heure à laquelle vous validez est enregistrée.</p>}
              <div><Button variant="primary" loading={busy} disabled={!file} onClick={submit}>{!online ? 'Garder pour l’envoyer au retour du réseau' : a.mine ? 'Redéposer' : 'Déposer mon travail'}</Button></div>
            </div>))}
        </div>
      )}

      {a.isTeacher && (
        <section>
          <h3 style={{ marginBottom: 14 }}>Travaux remis ({a.submissions.length})</h3>
          {a.submissions.length === 0 ? <Empty title="Aucun dépôt pour le moment" /> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Étudiant</th><th>Matricule</th><th>Remis le</th><th>Fichier</th><th>Note</th><th /></tr></thead>
              <tbody>{a.submissions.map((s: any) => (
                <tr key={s.id}>
                  <td><strong>{s.first_name} {s.last_name}</strong></td><td className="mono">{s.matricule}</td>
                  <td>{fmtDateTime(s.submitted_at)} {s.is_late ? <Badge kind="danger">retard</Badge> : null}{s.offline_at ? <Badge kind="accent">hors ligne : validé le {fmtDateTime(s.offline_at)} (heure de l’appareil, non vérifiée)</Badge> : null}</td>
                  <td>{s.file_id && <a href={fileUrl(s.file_id)} onClick={viewClick({ id: s.file_id, name: s.file_name ?? 'Fichier' })}>{s.file_name}</a>}</td>
                  <td>{s.status === 'graded' ? <Badge kind="success">{s.grade}/{a.max_points}</Badge> : <Badge kind="warning">À corriger</Badge>}</td>
                  <td><Button size="sm" onClick={() => setGrading(s)}>{s.status === 'graded' ? 'Modifier' : 'Corriger'}</Button></td>
                </tr>))}</tbody>
            </table></div>)}
        </section>
      )}
      {grading && <GradeModal sub={grading} max={a.max_points} onClose={() => setGrading(null)} onDone={() => { setGrading(null); qc.invalidateQueries({ queryKey: ['assignment', id] }); }} />}
    </div>
  );
}

function GradeModal({ sub, max, onClose, onDone }: { sub: any; max: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [grade, setGrade] = useState(sub.grade ?? '');
  const [feedback, setFeedback] = useState(sub.feedback ?? '');
  const m = useMutation({ mutationFn: () => api.post(`/learn/submissions/${sub.id}/grade`, { grade: Number(grade), feedback }), onSuccess: () => { toast('Correction enregistrée — l’étudiant est notifié', 'success'); onDone(); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title={`Corriger — ${sub.first_name} ${sub.last_name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={grade === ''} onClick={() => m.mutate()}>Enregistrer</Button></>}>
      <div className="stack">
        {sub.file_id && <a className="btn btn-secondary" href={fileUrl(sub.file_id)} onClick={viewClick({ id: sub.file_id, name: sub.file_name ?? 'Fichier' })}><I.download /> {sub.file_name}</a>}
        {sub.comment && <div className="alert info">Commentaire de l’étudiant : {sub.comment}</div>}
        <TextField label={`Note (sur ${max})`} type="number" min={0} max={max} step="0.25" value={grade} onChange={(e) => setGrade(e.target.value)} />
        <Field label="Commentaire pour l’étudiant">{(id) => <textarea id={id} className="textarea" value={feedback} onChange={(e) => setFeedback(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}
