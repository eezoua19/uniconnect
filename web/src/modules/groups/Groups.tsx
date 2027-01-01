import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtSize, fileUrl, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar, Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, Modal, PageHead, Progress, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar } from '../../components/Person';

const COLUMNS = [['todo', 'À faire'], ['doing', 'En cours'], ['review', 'En révision'], ['done', 'Terminé']] as const;

export function GroupsHome() {
  const nav = useNavigate();
  const [scope, setScope] = useState<'mine' | 'public'>('mine');
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['groups', scope], queryFn: () => api.get(`/groups?scope=${scope}`) });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniGroup" title="Groupes de travail" subtitle="Organise tes projets : tâches, fichiers et échanges au même endroit."
        actions={<Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Créer un groupe</Button>} />
      <Tabs value={scope} onChange={setScope} items={[{ id: 'mine', label: 'Mes groupes' }, { id: 'public', label: 'Groupes publics' }]} />
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0 ? <Empty title={scope === 'mine' ? 'Tu n’es dans aucun groupe' : 'Aucun groupe public'} icon={<I.users size={36} />} action={<Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Créer un groupe</Button>}>Crée un groupe pour ton prochain projet et invite tes camarades.</Empty> : (
        <div className="grid cols-3">{list.data.map((g: any) => (
          <Link key={g.id} to={`/groupes/${g.id}`} className="card interactive" style={{ color: 'inherit', textDecoration: 'none' }}>
            <div className="row spread" style={{ marginBottom: 6 }}><Badge kind={g.visibility === 'public' ? 'accent' : undefined}>{g.visibility === 'public' ? 'Public' : 'Privé'}</Badge>{g.my_status === 'invited' && <Badge kind="warning">Invitation</Badge>}</div>
            <h4>{g.name}</h4>{g.course_title && <div className="small muted">{g.course_title}</div>}
            <div style={{ margin: '14px 0 6px' }}><Progress label="Tâches terminées" value={g.task_count ? (g.done_count / g.task_count) * 100 : 0} kind="success" /></div>
            <div className="small muted">{g.done_count}/{g.task_count} tâches · {g.member_count} membre{g.member_count > 1 ? 's' : ''}</div>
          </Link>))}</div>)}
      {creating && <GroupForm onClose={() => setCreating(false)} onCreated={(id) => nav(`/groupes/${id}`)} />}
    </div>
  );
}

function GroupForm({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', description: '', visibility: 'private' });
  const m = useMutation({ mutationFn: () => api.post('/groups', f), onSuccess: (r) => { toast('Groupe créé', 'success'); onCreated(r.id); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title="Nouveau groupe" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={f.name.trim().length < 3} onClick={() => m.mutate()}>Créer</Button></>}>
      <div className="stack">
        <TextField label="Nom" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label="Description">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Visibilité" hint="Un groupe public peut être rejoint librement ; un groupe privé se rejoint sur invitation.">{(id) => <select id={id} className="select" value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value })}><option value="private">Privé (sur invitation)</option><option value="public">Public</option></select>}</Field>
      </div>
    </Modal>
  );
}

export function GroupDetail() {
  const { id } = useParams();
  const { me } = useAuth();
  const qc = useQueryClient(); const toast = useToast(); const nav = useNavigate();
  const [tab, setTab] = useState<'board' | 'list' | 'calendar' | 'files' | 'members' | 'activity'>('board');
  const [project, setProject] = useState<number | null>(null);
  const g = useQuery({ queryKey: ['group', Number(id)], queryFn: () => api.get(`/groups/${id}`), refetchInterval: 60_000 });
  const tasks = useQuery({ queryKey: ['group-tasks', id], queryFn: () => api.get(`/groups/${id}/tasks`), enabled: g.data?.my_status === 'active' });
  const [taskModal, setTaskModal] = useState<any>(null);
  const [inviting, setInviting] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const join = useMutation({ mutationFn: () => api.post(`/groups/${id}/join`), onSuccess: () => { toast('Tu as rejoint le groupe', 'success'); qc.invalidateQueries({ queryKey: ['group'] }); qc.invalidateQueries({ queryKey: ['groups'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  const leave = useMutation({ mutationFn: () => api.post(`/groups/${id}/leave`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['groups'] }); nav('/groupes'); }, onError: (e) => toast(errMsg(e), 'error') });
  const move = useMutation({
    mutationFn: (v: { id: number; status: string }) => api.patch(`/groups/tasks/${v.id}`, { status: v.status }),
    onMutate: async (v) => { // mise à jour optimiste du Kanban
      await qc.cancelQueries({ queryKey: ['group-tasks', id] });
      const prev = qc.getQueryData<any[]>(['group-tasks', id]);
      qc.setQueryData(['group-tasks', id], prev?.map((t) => (t.id === v.id ? { ...t, status: v.status } : t)));
      return { prev };
    },
    onError: (e, _v, ctx) => { qc.setQueryData(['group-tasks', id], ctx?.prev); toast(errMsg(e), 'error'); },
    onSettled: () => qc.invalidateQueries({ queryKey: ['group-tasks', id] }),
  });

  if (g.isLoading) return <ListSkeleton />;
  if (g.error) return <ErrorBox error={g.error} />;
  const grp = g.data;
  if (grp.my_status !== 'active') {
    return (
      <div className="stack" style={{ maxWidth: 640 }}>
        <PageHead eyebrow="UniGroup" title={grp.name} subtitle={grp.description} />
        <div className="card"><p className="muted">{grp.members.length} membre{grp.members.length > 1 ? 's' : ''} · {grp.visibility === 'public' ? 'Groupe public' : 'Sur invitation'}</p>
          <div style={{ marginTop: 14 }}>{grp.my_status === 'invited' || grp.visibility === 'public' ? <Button variant="primary" loading={join.isPending} onClick={() => join.mutate()}>{grp.my_status === 'invited' ? 'Accepter l’invitation' : 'Rejoindre le groupe'}</Button> : <p className="muted">Ce groupe est privé.</p>}</div></div>
      </div>);
  }
  const isLead = grp.my_role === 'lead';
  const projects: any[] = grp.projects;
  const allTasks: any[] = (tasks.data ?? []).filter((t: any) => !project || t.project_id === project);
  const mainProject = project ?? projects[0]?.id;

  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniGroup" title={grp.name} subtitle={grp.description || (grp.course_title ? `Cours : ${grp.course_title}` : undefined)}
        actions={<>{isLead && <Button onClick={() => setInviting(true)}><I.plus /> Inviter</Button>}<Button variant="primary" onClick={() => setTaskModal({ project_id: mainProject })}><I.plus /> Nouvelle tâche</Button><Button variant="ghost" onClick={() => confirm('Quitter ce groupe ?') && leave.mutate()}>Quitter</Button></>} />
      <div className="row wrap spread">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'board', label: 'Kanban' }, { id: 'list', label: 'Liste' }, { id: 'calendar', label: 'Calendrier' }, { id: 'files', label: 'Échanges et fichiers' }, { id: 'members', label: 'Membres', count: grp.members.filter((m: any) => m.status === 'active').length }, { id: 'activity', label: 'Historique' }]} />
        {['board', 'list', 'calendar'].includes(tab) && (
          <div className="row"><select className="select" style={{ width: 200 }} aria-label="Projet" value={project ?? ''} onChange={(e) => setProject(e.target.value ? Number(e.target.value) : null)}><option value="">Tous les projets</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select><Button size="sm" onClick={() => setNewProject(true)}>+ Projet</Button></div>)}
      </div>

      {tab === 'board' && (
        <div className="kanban">
          {COLUMNS.map(([key, label]) => {
            const col = allTasks.filter((t) => t.status === key);
            return (
              // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- le glisser-déposer est un raccourci souris ; l'équivalent clavier existe : la liste « Déplacer » de chaque carte
              <div key={key} className="kanban-col" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const tid = Number(e.dataTransfer.getData('text/task')); const t = allTasks.find((x) => x.id === tid); if (t && t.status !== key) move.mutate({ id: tid, status: key }); }}>
                <div className="row spread kanban-head"><strong>{label}</strong><span className="badge">{col.length}</span></div>
                <div className="stack" style={{ ['--gap' as any]: '8px', minHeight: 60 }}>
                  {col.map((t) => (
                    <div key={t.id} className="kanban-card" draggable onDragStart={(e) => e.dataTransfer.setData('text/task', String(t.id))} onClick={() => setTaskModal(t)} tabIndex={0} role="button" aria-label={`${t.title}, ${label}`}
                      onKeyDown={(e) => { if (e.key === 'Enter') setTaskModal(t); }}>
                      <div style={{ fontWeight: 600 }}>{t.title}</div>
                      <div className="row spread small muted" style={{ marginTop: 8 }}>
                        <span>{t.due_on ? <span style={{ color: t.due_on < new Date().toISOString().slice(0, 10) && t.status !== 'done' ? 'var(--danger-500)' : undefined }}><I.clock size={12} style={{ verticalAlign: -2 }} /> {fmtDate(t.due_on, { day: 'numeric', month: 'short' })}</span> : ''}{t.comment_count > 0 && <> · 💬 {t.comment_count}</>}</span>
                        {t.assignee_name ? <span className="avatar sm" title={t.assignee_name}>{t.assignee_name.split(' ').map((w: string) => w[0]).join('').slice(0, 2)}</span> : <span className="faint">—</span>}
                      </div>
                      <select className="select" style={{ marginTop: 8, height: 30, fontSize: '0.78rem' }} aria-label={`Déplacer « ${t.title} »`} value={t.status} onClick={(e) => e.stopPropagation()} onChange={(e) => move.mutate({ id: t.id, status: e.target.value })}>{COLUMNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    </div>))}
                </div>
              </div>);
          })}
        </div>)}

      {tab === 'list' && (allTasks.length === 0 ? <Empty title="Aucune tâche">Crée la première tâche du projet.</Empty> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Tâche</th><th>Statut</th><th>Responsable</th><th>Échéance</th></tr></thead>
          <tbody>{allTasks.map((t) => <tr key={t.id} style={{ cursor: 'pointer' }} onClick={() => setTaskModal(t)}><td><strong>{t.title}</strong><div className="small faint">{t.project_name}</div></td><td><Badge kind={t.status === 'done' ? 'success' : t.status === 'review' ? 'warning' : undefined}>{COLUMNS.find(([k]) => k === t.status)![1]}</Badge></td><td>{t.assignee_name ?? '—'}</td><td className="mono">{t.due_on ? fmtDate(t.due_on) : '—'}</td></tr>)}</tbody></table></div>))}

      {tab === 'calendar' && <TaskCalendar tasks={allTasks} onPick={setTaskModal} />}

      {tab === 'files' && <Posts group={grp} />}
      {tab === 'members' && <Members group={grp} isLead={isLead} meId={me!.user.id} />}
      {tab === 'activity' && <div className="card divider-list" style={{ padding: '0 20px' }}>{grp.activity.map((a: any, i: number) => <div key={i} className="list-row"><div className="grow"><strong>{a.actor}</strong> — {a.action}{a.details ? ` « ${a.details} »` : ''}</div><span className="small faint">{relative(a.at)}</span></div>)}</div>}

      {taskModal && <TaskModal groupId={grp.id} members={grp.members.filter((m: any) => m.status === 'active')} projects={projects} task={taskModal} onClose={() => setTaskModal(null)} />}
      {inviting && <InviteModal groupId={grp.id} onClose={() => setInviting(false)} />}
      {newProject && <ProjectModal groupId={grp.id} onClose={() => setNewProject(false)} />}
    </div>
  );
}

function TaskCalendar({ tasks, onPick }: { tasks: any[]; onPick: (t: any) => void }) {
  const dated = tasks.filter((t) => t.due_on).sort((a, b) => a.due_on.localeCompare(b.due_on));
  const undated = tasks.filter((t) => !t.due_on);
  if (!tasks.length) return <Empty title="Aucune tâche" />;
  const byDay = dated.reduce((m: Record<string, any[]>, t) => { (m[t.due_on] ??= []).push(t); return m; }, {});
  return (
    <div className="stack">
      {Object.entries(byDay).map(([day, ts]) => (
        <div key={day} className="card"><h4 className="cap-first" style={{ marginBottom: 8 }}>{fmtDate(day + 'T12:00:00', { weekday: 'long', day: 'numeric', month: 'long' })}</h4>
          {ts.map((t) => <button key={t.id} className="list-row clickable" style={{ background: 'none', border: 0, width: 'calc(100% + 24px)', textAlign: 'left', color: 'inherit' }} onClick={() => onPick(t)}><div className="grow"><strong>{t.title}</strong></div><span className="small muted">{t.assignee_name ?? 'Non assigné'}</span><Badge kind={t.status === 'done' ? 'success' : undefined}>{COLUMNS.find(([k]) => k === t.status)![1]}</Badge></button>)}</div>))}
      {undated.length > 0 && <p className="small muted">{undated.length} tâche{undated.length > 1 ? 's' : ''} sans échéance.</p>}
    </div>
  );
}

function TaskModal({ members, projects, task, onClose }: { groupId: number; members: any[]; projects: any[]; task: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const isNew = !task.id;
  const [f, setF] = useState({ title: task.title ?? '', description: task.description ?? '', status: task.status ?? 'todo', assignee_id: task.assignee_id ?? '', due_on: task.due_on ?? '', project_id: task.project_id ?? projects[0]?.id });
  const [comment, setComment] = useState('');
  const comments = useQuery({ queryKey: ['task-comments', task.id], queryFn: () => api.get(`/groups/tasks/${task.id}/comments`), enabled: !isNew });
  const done = () => { qc.invalidateQueries({ queryKey: ['group-tasks'] }); qc.invalidateQueries({ queryKey: ['group'] }); };
  const save = useMutation({
    mutationFn: () => { const body = { title: f.title, description: f.description, status: f.status, assignee_id: f.assignee_id || null, due_on: f.due_on || null }; return isNew ? api.post(`/groups/projects/${f.project_id}/tasks`, body) : api.patch(`/groups/tasks/${task.id}`, body); },
    onSuccess: () => { done(); onClose(); toast(isNew ? 'Tâche créée' : 'Tâche mise à jour', 'success'); }, onError: (e) => toast(errMsg(e), 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/groups/tasks/${task.id}`), onSuccess: () => { done(); onClose(); }, onError: (e) => toast(errMsg(e), 'error') });
  const post = useMutation({ mutationFn: () => api.post(`/groups/tasks/${task.id}/comments`, { body: comment }), onSuccess: () => { setComment(''); comments.refetch(); done(); } });
  return (
    <Modal title={isNew ? 'Nouvelle tâche' : 'Tâche'} onClose={onClose} footer={<>{!isNew && <Button variant="ghost" onClick={() => confirm('Supprimer cette tâche ?') && del.mutate()}><I.trash size={15} /> Supprimer</Button>}<span className="grow" /><Button variant="ghost" onClick={onClose}>Fermer</Button><Button variant="primary" loading={save.isPending} disabled={f.title.trim().length < 2} onClick={() => save.mutate()}>Enregistrer</Button></>}>
      <div className="stack">
        <TextField label="Titre" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Field label="Description">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Statut">{(id) => <select id={id} className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{COLUMNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
          <Field label="Responsable">{(id) => <select id={id} className="select" value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: e.target.value })}><option value="">Non assigné</option>{members.map((m) => <option key={m.id} value={m.id}>{m.first_name} {m.last_name}</option>)}</select>}</Field>
          <TextField label="Échéance" type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} />
          {isNew && projects.length > 1 && <Field label="Projet">{(id) => <select id={id} className="select" value={f.project_id} onChange={(e) => setF({ ...f, project_id: Number(e.target.value) })}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>}
        </div>
        {!isNew && (
          <div><div className="eyebrow" style={{ marginBottom: 8 }}>Commentaires</div>
            <div className="stack" style={{ ['--gap' as any]: '8px' }}>{comments.data?.map((c: any) => <div key={c.id} className="small"><strong>{c.author_name}</strong> <span className="faint">{relative(c.created_at)}</span><div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div></div>)}</div>
            <div className="row" style={{ marginTop: 10 }}><input className="input" aria-label="Ajouter un commentaire" placeholder="Ajouter un commentaire…" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && comment.trim() && post.mutate()} /><Button disabled={!comment.trim()} onClick={() => post.mutate()}>Publier</Button></div></div>)}
      </div>
    </Modal>
  );
}

function Posts({ group }: { group: any }) {
  const qc = useQueryClient(); const toast = useToast();
  const [body, setBody] = useState(''); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false);
  async function post() {
    setBusy(true);
    try { const up = file ? await api.upload(file, 'group') : null; await api.post(`/groups/${group.id}/posts`, { body, file_id: up?.id ?? null }); setBody(''); setFile(null); qc.invalidateQueries({ queryKey: ['group'] }); }
    catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <div className="card stack"><textarea className="textarea" aria-label="Message au groupe" placeholder="Partager un message ou un fichier avec le groupe…" value={body} onChange={(e) => setBody(e.target.value)} />
        <div className="row spread"><FilePicker onPick={setFile} label="Joindre un fichier" /><Button variant="primary" loading={busy} disabled={!body.trim() && !file} onClick={post}>Publier</Button></div></div>
      {group.posts.map((p: any) => (
        <div key={p.id} className="card"><div className="row" style={{ marginBottom: 6 }}><strong>{p.author_name}</strong><span className="small faint">{relative(p.created_at)}</span></div>
          {p.body && <p style={{ whiteSpace: 'pre-wrap' }}>{p.body}</p>}{p.file_id && <a className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} href={fileUrl(p.file_id)}><I.download size={15} /> {p.file_name} ({fmtSize(p.file_size)})</a>}</div>))}
      {group.posts.length === 0 && <Empty title="Aucun échange">Partage le premier message ou fichier.</Empty>}
    </div>
  );
}

function Members({ group, isLead, meId }: { group: any; isLead: boolean; meId: number }) {
  const qc = useQueryClient(); const toast = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ['group'] });
  const role = useMutation({ mutationFn: (v: { id: number; role: string }) => api.patch(`/groups/${group.id}/members/${v.id}`, { role: v.role }), onSuccess: refresh, onError: (e) => toast(errMsg(e), 'error') });
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/groups/${group.id}/members/${id}`), onSuccess: refresh, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <div className="card divider-list" style={{ padding: '0 20px', maxWidth: 720 }}>
      {group.members.map((m: any) => (
        <div key={m.id} className="list-row"><PersonAvatar person={m} /><div className="grow"><strong>{m.first_name} {m.last_name}</strong>{m.id === meId && <span className="faint"> (toi)</span>}</div>
          {m.status === 'invited' ? <Badge kind="warning">Invité</Badge> : <Badge kind={m.role === 'lead' ? 'accent' : undefined}>{m.role === 'lead' ? 'Responsable' : 'Membre'}</Badge>}
          {isLead && m.id !== meId && <><Button size="sm" onClick={() => role.mutate({ id: m.id, role: m.role === 'lead' ? 'member' : 'lead' })}>{m.role === 'lead' ? 'Retirer responsable' : 'Nommer responsable'}</Button><Button size="sm" variant="ghost" icon aria-label="Retirer du groupe" onClick={() => confirm('Retirer ce membre ?') && remove.mutate(m.id)}><I.x size={15} /></Button></>}
        </div>))}
    </div>
  );
}

function InviteModal({ groupId, onClose }: { groupId: number; onClose: () => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [q, setQ] = useState('');
  const users = useQuery({ queryKey: ['chat-users', q], queryFn: () => api.get(`/chat/users?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const invite = useMutation({ mutationFn: (uid: number) => api.post(`/groups/${groupId}/invite`, { user_id: uid }), onSuccess: (r) => { toast(r.alreadyMember ? 'Déjà invité ou membre' : 'Invitation envoyée', 'success'); qc.invalidateQueries({ queryKey: ['group'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title="Inviter des membres" onClose={onClose}>
      <div className="stack"><TextField label="Rechercher une personne" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {users.data?.map((u: any) => <div key={u.id} className="list-row"><Avatar first={u.first_name} last={u.last_name} /><div className="grow"><strong>{u.first_name} {u.last_name}</strong><div className="small muted">{u.role_name}{u.program_code ? ` · ${u.program_code} ${u.level_code}` : ''}</div></div><Button size="sm" onClick={() => invite.mutate(u.id)}>Inviter</Button></div>)}</div>
    </Modal>
  );
}

function ProjectModal({ groupId, onClose }: { groupId: number; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ name: '', description: '', due_on: '' });
  const m = useMutation({ mutationFn: () => api.post(`/groups/${groupId}/projects`, { ...f, due_on: f.due_on || null }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['group'] }); onClose(); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title="Nouveau projet" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={f.name.trim().length < 2} onClick={() => m.mutate()}>Créer</Button></>}>
      <div className="stack"><TextField label="Nom" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><TextField label="Échéance (facultatif)" type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></div>
    </Modal>
  );
}
