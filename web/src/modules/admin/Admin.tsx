import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, fmtDateTime, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { roleLabel } from '../../app/Shell';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, SortTh, Tabs, TextField, errMsg, useToast, type Sort } from '../../components/ui';
import { ImportRoster } from './ImportRoster';
import { I } from '../../components/icons';
import { CopilotPanel } from './Copilot';

export function ReauthModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function go() { setBusy(true); setErr(''); try { await api.post('/auth/reauth', { password: pw }); onDone(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } }
  return (
    <Modal title="Confirmer ton identité" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={busy} disabled={!pw} onClick={go}>Confirmer</Button></>}>
      <div className="stack"><p className="muted">Cette opération est sensible. Saisis à nouveau ton mot de passe (valable 10 minutes).</p>{err && <div className="alert error">{err}</div>}<TextField label="Mot de passe" type="password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && pw && go()} /></div>
    </Modal>
  );
}

/** Exécute une action sensible en demandant la réauthentification si le serveur l'exige (HTTP 428). */
type Sensitive = { fn: () => Promise<any>; onOk?: (r: any) => void };
export function useSensitive() {
  const toast = useToast();
  const [pending, setPending] = useState<Sensitive | null>(null);
  /** Exécute `fn` ; si le serveur exige une réauthentification (428), demande le mot de passe puis relance, et appelle `onOk` avec le résultat. */
  const run = async (fn: () => Promise<any>, onOk?: (r: any) => void) => {
    try { const r = await fn(); onOk?.(r); }
    catch (e: any) { if (e?.status === 428) setPending({ fn, onOk }); else throw e; }
  };
  const modal = pending ? (
    <ReauthModal onClose={() => setPending(null)} onDone={async () => {
      const p = pending; setPending(null);
      try { const r = await p.fn(); p.onOk?.(r); } catch (e) { toast(errMsg(e), 'error'); }
    }} />
  ) : null;
  return { run, modal };
}

export function AdminHome() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'overview' | 'copilot' | 'users' | 'moderation' | 'mail' | 'broadcast'>('overview');
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Administration" title="Administration de la plateforme" />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'overview', label: 'Vue d’ensemble' }, { id: 'copilot', label: 'Copilote' }, { id: 'users', label: 'Utilisateurs' }, ...(can('moderation.handle') ? [{ id: 'moderation' as const, label: 'Modération' }] : []), ...(can('mail.broadcast') ? [{ id: 'broadcast' as const, label: 'Envoyer un e-mail' }] : []), ...(can('settings.manage') ? [{ id: 'mail' as const, label: 'E-mails (file locale)' }] : [])]} />
      {tab === 'overview' && <Overview />}{tab === 'copilot' && <CopilotPanel />}{tab === 'users' && <Users />}{tab === 'moderation' && <Moderation />}{tab === 'broadcast' && <Broadcast />}{tab === 'mail' && <Mail />}
    </div>
  );
}

function Overview() {
  const q = useQuery({ queryKey: ['admin-stats'], queryFn: () => api.get('/admin/stats') });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data;
  const Stat = ({ l, v, warn }: { l: string; v: any; warn?: boolean }) => <div className="card"><div className="eyebrow">{l}</div><div className="stat" style={{ color: warn && v > 0 ? 'var(--warning-700)' : undefined }}>{v}</div></div>;
  const max = Math.max(1, ...s.activity14d.map((a: any) => a.n));
  return (
    <div className="stack">
      <div className="grid cols-4"><Stat l="Comptes" v={s.users.total} /><Stat l="Actifs (7 j)" v={s.users.active7d} /><Stat l="Demandes ouvertes" v={s.support.open} /><Stat l="Signalements" v={s.moderation.open} warn /></div>
      {s.disk && <DiskCard d={s.disk} />}
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card"><h4 style={{ marginBottom: 12 }}>Répartition par rôle</h4>{s.users.byRole.map((r: any) => <div key={r.code} className="row spread" style={{ marginBottom: 8 }}><span>{r.name}</span><strong>{r.n}</strong></div>)}</div>
        <div className="card"><h4 style={{ marginBottom: 12 }}>Contenu publié</h4><div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>{([['Cours', s.content.courses], ['Ressources', s.content.resources], ['Annonces', s.content.announcements], ['Événements', s.content.events]] as const).map(([l, v]) => <div key={l}><div className="eyebrow">{l}</div><strong style={{ fontSize: '1.4rem' }}>{v}</strong></div>)}</div></div>
      </div>
      <div className="card"><h4 style={{ marginBottom: 10 }}>Activité des 14 derniers jours</h4><div className="spark">{s.activity14d.length ? s.activity14d.map((a: any) => <span key={a.day} title={`${a.day} : ${a.n}`} style={{ height: `${Math.max(6, (a.n / max) * 100)}%` }} />) : <span className="muted small">Pas encore d’activité enregistrée.</span>}</div></div>
      {s.security && (
        <div className="card"><div className="card-head"><h4>Sécurité et exploitation</h4><Link to="/super" className="small">Ouvrir la supervision</Link></div>
          <div className="grid cols-4"><div><div className="eyebrow">Échecs de connexion (24 h)</div><strong style={{ fontSize: '1.4rem' }}>{s.security.failedLogins24h}</strong></div><div><div className="eyebrow">Comptes verrouillés</div><strong style={{ fontSize: '1.4rem' }}>{s.security.lockedAccounts}</strong></div><div><div className="eyebrow">Sessions admin</div><strong style={{ fontSize: '1.4rem' }}>{s.security.adminSessions}</strong></div><div><div className="eyebrow">Super administrateurs</div><strong style={{ fontSize: '1.4rem' }}>{s.security.superadmins}</strong></div></div>
          <hr /><div className="small muted">{s.backups.last ? <>Dernière sauvegarde : {fmtDateTime(s.backups.last.created_at)} — {s.backups.last.status === 'ok' ? 'réussie' : 'ÉCHEC'}</> : 'Aucune sauvegarde enregistrée.'} · Assistant IA : {s.ai.configured ? s.ai.provider : 'non configuré (recherche documentaire)'}</div></div>)}
      {s.modules && s.modules.length > 0 && <div className="card"><h4 style={{ marginBottom: 12 }}>Usage des modules (30 jours, actions réelles)</h4>{s.modules.map((m: any) => <div key={m.module} className="row spread" style={{ marginBottom: 6 }}><span>{m.module}</span><strong>{m.n}</strong></div>)}</div>}
    </div>
  );
}

const DISK_LEVEL = {
  ok: { kind: 'success', label: 'Espace suffisant', hint: 'Rien à faire.' },
  warn: { kind: 'warning', label: 'Espace bas', hint: 'Supprime d’anciens fichiers ou agrandis le disque avant que les envois soient refusés.' },
  critical: { kind: 'danger', label: 'Disque presque plein', hint: 'Les envois de fichiers sont refusés. Libère de la place ou agrandis le disque maintenant.' },
  unknown: { kind: undefined, label: 'Espace inconnu', hint: 'Le serveur ne sait pas mesurer l’espace libre sur cet hébergement.' },
} as const;

/** Espace disque du serveur : alerte avant que les envois de fichiers soient refusés (voir lib/diskwatch côté serveur). */
function DiskCard({ d }: { d: { freeMb: number | null; warnMb: number; minFreeMb: number; storageMb: number; level: keyof typeof DISK_LEVEL } }) {
  const lv = DISK_LEVEL[d.level] ?? DISK_LEVEL.unknown;
  const free = d.freeMb === null ? '—' : d.freeMb >= 1024 ? `${(d.freeMb / 1024).toFixed(1).replace('.', ',')} Go` : `${d.freeMb} Mo`;
  return (
    <div className="card" role="group" aria-label="Espace disque du serveur">
      <div className="card-head"><h4>Espace disque</h4><Badge kind={lv.kind} dot>{lv.label}</Badge></div>
      <div className="row wrap" style={{ ['--gap' as any]: '24px' }}>
        <div><div className="eyebrow">Libre sur le serveur</div><strong style={{ fontSize: '1.4rem' }}>{free}</strong></div>
        <div><div className="eyebrow">Fichiers déposés</div><strong style={{ fontSize: '1.4rem' }}>{d.storageMb >= 1024 ? `${(d.storageMb / 1024).toFixed(1).replace('.', ',')} Go` : `${d.storageMb} Mo`}</strong></div>
      </div>
      <div className="small muted" style={{ marginTop: 8 }}>{lv.hint} Alerte sous {d.warnMb >= 1024 ? `${(d.warnMb / 1024).toFixed(1).replace('.', ',')} Go` : `${d.warnMb} Mo`}, envois refusés sous {d.minFreeMb} Mo.</div>
    </div>
  );
}

function Users() {
  const { can } = useAuth();
  const qc = useQueryClient(); const toast = useToast(); const { run, modal } = useSensitive();
  const [q, setQ] = useState(''); const [role, setRole] = useState(''); const [status, setStatus] = useState(''); const [creating, setCreating] = useState(false); const [importing, setImporting] = useState(false);
  const list = useQuery({ queryKey: ['admin-users', q, role, status], queryFn: () => api.get(`/admin/users${qs({ q, role, status })}`), placeholderData: (p) => p });
  const [detail, setDetail] = useState<number | null>(null);
  const [sort, setSort] = useState<Sort>({ k: 'name', dir: 1 });
  const users = useMemo(() => {
    const val = (u: any) => (sort.k === 'name' ? `${u.last_name} ${u.first_name}`.toLowerCase() : sort.k === 'program' ? `${u.program ?? ''} ${u.level ?? ''}`.toLowerCase() : sort.k === 'seen' ? (u.last_seen_at ? Date.parse(u.last_seen_at) : 0) : u.status);
    return [...(list.data?.users ?? [])].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.dir);
  }, [list.data, sort]);
  const setS = useMutation({ mutationFn: (v: { id: number; status: string }) => api.post(`/admin/users/${v.id}/status`, { status: v.status }), onSuccess: () => { toast('Statut du compte mis à jour', 'success'); qc.invalidateQueries({ queryKey: ['admin-users'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <div className="stack">
      <div className="row wrap spread"><div className="row wrap"><input className="input" style={{ width: 260 }} placeholder="Nom, e-mail, matricule…" aria-label="Rechercher un utilisateur" value={q} onChange={(e) => setQ(e.target.value)} /><select className="select" style={{ width: 190 }} aria-label="Rôle" value={role} onChange={(e) => setRole(e.target.value)}><option value="">Tous les rôles</option>{['student', 'teacher', 'officer', 'admin', 'superadmin'].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select><select className="select" style={{ width: 150 }} aria-label="Statut" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tous statuts</option><option value="active">Actifs</option><option value="suspended">Suspendus</option></select></div>{can('users.manage') && <Button onClick={() => setImporting(true)}><I.upload /> Importer les inscriptions (CSV)</Button>}{can('users.manage') && <Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Créer un compte</Button>}</div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : (
        <><div className="table-wrap"><table className="table"><thead><tr><SortTh label="Nom" k="name" sort={sort} onSort={setSort} /><th>Rôles</th><SortTh label="Filière" k="program" sort={sort} onSort={setSort} /><SortTh label="Dernière activité" k="seen" sort={sort} onSort={setSort} /><SortTh label="Statut" k="status" sort={sort} onSort={setSort} /><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{users.map((u: any) => <tr key={u.id}><td><strong>{u.last_name} {u.first_name}</strong><div className="small faint">{u.email}{u.matricule ? ` · ${u.matricule}` : ''}</div></td><td>{u.roles.map((r: string) => <Badge key={r} kind={r === 'superadmin' ? 'official' : r === 'admin' ? 'accent' : undefined}>{roleLabel(r)}</Badge>)} {u.mfa_enabled ? <span title="Double authentification activée" className="faint"><I.lock size={14} aria-label="Double authentification activée" role="img" /></span> : null}</td><td>{u.program ? `${u.program} ${u.level ?? ''}` : '—'}</td><td className="small muted">{u.last_seen_at ? relative(u.last_seen_at) : 'Jamais'}</td><td><Badge kind={u.status === 'active' ? 'success' : 'danger'} dot>{u.status === 'active' ? 'Actif' : 'Suspendu'}</Badge></td>
            <td><div className="row" style={{ ['--gap' as any]: '4px' }}><Button size="sm" variant="ghost" onClick={() => setDetail(u.id)}>Détails</Button>{can('users.manage') && <Button size="sm" variant="ghost" onClick={() => setS.mutate({ id: u.id, status: u.status === 'active' ? 'suspended' : 'active' })}>{u.status === 'active' ? 'Suspendre' : u.status === 'pending' ? 'Activer' : 'Réactiver'}</Button>}</div></td></tr>)}</tbody></table></div><div className="small muted">{list.data.total} compte{list.data.total > 1 ? 's' : ''}</div></>)}
      {creating && <CreateUser run={run} onClose={() => setCreating(false)} />}
      {importing && <ImportRoster run={run} onClose={() => setImporting(false)} />}
      {detail && <UserDetail id={detail} onClose={() => setDetail(null)} />}
      {modal}
    </div>
  );
}

function CreateUser({ run, onClose }: { run: (fn: () => Promise<any>, onOk?: (r: any) => void) => Promise<void>; onClose: () => void }) {
  const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ email: '', first_name: '', last_name: '', role: 'teacher', password: '', department_id: '' });
  const dir = useQuery({ queryKey: ['directory'], queryFn: () => api.get<any>('/campus/directory'), enabled: f.role === 'secretary' });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const roles = ['student', 'teacher', ...(can('users.manage_admins') ? ['secretary', 'communication', 'officer', 'admin'] : [])];
  const submit = async () => {
    setBusy(true); setErr({});
    try {
      await run(() => api.post('/admin/users', { ...f, department_id: f.role === 'secretary' && f.department_id ? Number(f.department_id) : undefined, roles: [f.role] }), () => { toast('Compte créé. Transmets le mot de passe temporaire par un canal sûr.', 'success'); qc.invalidateQueries({ queryKey: ['admin-users'] }); onClose(); });
    } catch (e: any) { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Créer un compte" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={busy} disabled={!f.email || !f.first_name || !f.last_name || f.password.length < 10 || (f.role === 'secretary' && !f.department_id)} onClick={submit}>Créer</Button></>}>
      <div className="stack">
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Prénom" value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} /><TextField label="Nom" value={f.last_name} onChange={(e) => setF({ ...f, last_name: e.target.value })} /></div>
        <TextField label="Adresse e-mail" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={err.email} />
        <Field label="Rôle">{(id) => <select id={id} className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select>}</Field>
        {f.role === 'secretary' && <Field label="Département géré" hint="Le secrétariat ne gère que les emplois du temps de ce département.">{(id) => <select id={id} className="select" value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}><option value="">Choisir…</option>{(dir.data?.departments ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>}
        <TextField label="Mot de passe temporaire" type="text" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} hint="10 caractères minimum. Le Super Administrateur ne peut pas être créé ici." />
      </div>
    </Modal>
  );
}

function UserDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ['admin-user', id], queryFn: () => api.get(`/admin/users/${id}`) });
  return (
    <Modal title="Détails du compte" onClose={onClose}>
      {q.isLoading ? <ListSkeleton rows={3} /> : q.error ? <ErrorBox error={q.error} /> : (
        <div className="stack"><div><strong>{q.data.first_name} {q.data.last_name}</strong><div className="small muted">{q.data.email}</div></div>
          <div className="row wrap">{q.data.roles.map((r: string) => <Badge key={r}>{roleLabel(r)}</Badge>)}</div>
          <div><div className="eyebrow" style={{ marginBottom: 6 }}>Permissions effectives ({q.data.permissions.length})</div><div className="row wrap" style={{ ['--gap' as any]: '6px' }}>{q.data.permissions.map((p: string) => <span key={p} className="badge mono">{p}</span>)}</div></div>
          <div><div className="eyebrow" style={{ marginBottom: 6 }}>Dernières connexions</div>{q.data.logins.map((l: any, i: number) => <div key={i} className="small"><Badge kind={l.success ? 'success' : 'danger'}>{l.success ? 'OK' : 'Échec'}</Badge> {fmtDateTime(l.created_at)} · {l.ip}</div>)}</div></div>)}
    </Modal>
  );
}

function Moderation() {
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['moderation'], queryFn: () => api.get('/admin/moderation') });
  const act = useMutation({ mutationFn: (v: { id: number; action: string }) => api.post(`/admin/moderation/${v.id}`, { action: v.action }), onSuccess: () => { toast('Signalement traité', 'success'); qc.invalidateQueries({ queryKey: ['moderation'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  const LINK: Record<string, string> = { lost_item: '/trouve/', map_building: '/carte?lieu=' };
  const linkOf = (r: any) => (r.entity === 'club_post' ? r.club_id && `/communaute/clubs/${r.club_id}?publication=${r.entity_id}` : LINK[r.entity] && `${LINK[r.entity]}${r.entity_id}`);
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data.length) return <Empty title="Aucun signalement en attente" icon={<I.check size={36} />}>La file de modération est vide.</Empty>;
  return <div className="stack">{q.data.map((r: any) => <div key={r.id} className="card row" style={{ alignItems: 'flex-start' }}><div className="grow"><div className="row wrap" style={{ ['--gap' as any]: '6px' }}><Badge kind="warning">{{ lost_item: 'Objet perdu', message: 'Message', map_building: 'Lieu', club_post: 'Publication de club' }[r.entity as string] ?? r.entity}</Badge><span className="small faint">signalé par {r.reporter_name} · {relative(r.created_at)}</span></div><p style={{ marginTop: 6 }}>{r.reason}</p>{linkOf(r) && <Link className="small" to={linkOf(r)}>Voir le contenu</Link>}</div><div className="row"><Button size="sm" variant="primary" onClick={() => act.mutate({ id: r.id, action: 'resolve' })}>Traité</Button><Button size="sm" onClick={() => act.mutate({ id: r.id, action: 'dismiss' })}>Rejeter</Button></div></div>)}</div>;
}

const AUDIENCE_LABEL: Record<string, string> = { all: 'Tous', students: 'Étudiants', teachers: 'Enseignants', staff: 'Personnel', me: 'Essai' };

/** Historique des envois en masse : combien de messages le service d'envoi a réellement acceptés, avec sa référence pour chacun. */
function BroadcastHistory() {
  const [open, setOpen] = useState<number | null>(null);
  const q = useQuery({
    queryKey: ['mail-broadcasts'], queryFn: () => api.get('/admin/mail-broadcasts'),
    refetchInterval: (query) => ((query.state.data as any)?.broadcasts ?? []).some((b: any) => b.queued > 0) ? 4000 : false,
  });
  const list: any[] = q.data?.broadcasts ?? [];
  const state = (b: any) => b.queued > 0 ? { kind: 'warning' as const, text: 'En cours d’envoi' }
    : b.failed > 0 ? { kind: 'danger' as const, text: `${b.failed} échec${b.failed > 1 ? 's' : ''}` }
    : b.sent >= b.recipients ? { kind: 'success' as const, text: 'Tout est parti' }
    : b.dev > 0 ? { kind: 'warning' as const, text: 'Non envoyé (aucun service)' } : { kind: 'warning' as const, text: 'Incomplet' };
  return (
    <div className="card stack">
      <div><strong>Historique des envois</strong><div className="small muted">« Envoyé » veut dire que le service d’envoi{q.data?.provider === 'brevo' ? ' (Brevo)' : ''} a accepté le message et t’a donné une référence. La boîte du destinataire peut encore le classer en spam.</div></div>
      {q.isLoading ? <ListSkeleton /> : !list.length ? <Empty title="Aucun envoi pour l’instant" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Date</th><th>Objet</th><th>Groupe</th><th>Envoyés</th><th>Statut</th><th><span className="sr-only">Détails</span></th></tr></thead><tbody>
          {list.map((b) => { const st = state(b); return (
            <tr key={b.id}><td className="small">{fmtDateTime(b.created_at)}</td><td>{b.subject}</td><td>{AUDIENCE_LABEL[b.audience] ?? b.audience}</td>
              <td><progress value={b.sent} max={b.recipients} aria-label={`${b.sent} envoyés sur ${b.recipients}`} style={{ width: 80, verticalAlign: 'middle' }} /> <span className="small">{b.sent} / {b.recipients}</span></td>
              <td><Badge kind={st.kind}>{st.text}</Badge>{b.last_error && b.failed > 0 && <div className="small muted">{b.last_error}</div>}</td>
              <td><Button size="sm" onClick={() => setOpen(b.id)}>Détails</Button></td></tr>
          ); })}
        </tbody></table></div>
      )}
      {open !== null && <BroadcastDetails id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function BroadcastDetails({ id, onClose }: { id: number; onClose: () => void }) {
  const toast = useToast(); const qc = useQueryClient(); const sensitive = useSensitive();
  const q = useQuery({ queryKey: ['mail-broadcast', id], queryFn: () => api.get(`/admin/mail-broadcasts/${id}/messages`), refetchInterval: 4000 });
  const msgs: any[] = q.data?.messages ?? [];
  const failed = msgs.filter((m) => m.status === 'failed').length;
  async function retry() {
    try { await sensitive.run(() => api.post(`/admin/mail-broadcasts/${id}/retry`, {}), (r) => { toast(`${r.requeued} message${r.requeued > 1 ? 's' : ''} remis en file`, 'success'); qc.invalidateQueries({ queryKey: ['mail-broadcast', id] }); qc.invalidateQueries({ queryKey: ['mail-broadcasts'] }); }); }
    catch (e) { toast(errMsg(e), 'error'); }
  }
  const label = (s: string) => ({ sent: 'Envoyé', queued: 'En attente', failed: 'Échec', dev: 'Non envoyé' }[s] ?? s);
  return (
    <Modal title={q.data ? `Envoi : ${q.data.broadcast.subject}` : 'Détails de l’envoi'} onClose={onClose} footer={<>{failed > 0 && <Button variant="primary" onClick={retry}>Renvoyer les {failed} échec{failed > 1 ? 's' : ''}</Button>}<Button variant="ghost" onClick={onClose}>Fermer</Button></>}>
      {q.isLoading ? <ListSkeleton /> : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, ['--gap' as any]: '0px' }}>
          {msgs.map((m) => (
            <li key={m.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border, #e5e7eb)' }}>
              <div className="row wrap" style={{ justifyContent: 'space-between', ['--gap' as any]: '8px' }}>
                <span style={{ overflowWrap: 'anywhere' }}>{m.to_email}</span>
                <Badge kind={m.status === 'sent' ? 'success' : m.status === 'failed' ? 'danger' : 'warning'}>{label(m.status)}</Badge>
              </div>
              <div className="small faint" style={{ overflowWrap: 'anywhere' }}>{m.provider_id ? `Réf. du service : ${m.provider_id}` : 'Pas de référence du service'}</div>
              <div className="small muted">{m.sent_at ? `Envoyé le ${fmtDateTime(m.sent_at)}` : 'Pas encore envoyé'}{m.last_error ? ` · ${m.last_error}` : ''}</div>
            </li>
          ))}
        </ul>
      )}
      {sensitive.modal}
    </Modal>
  );
}

function Broadcast() {
  const toast = useToast(); const qc = useQueryClient(); const sensitive = useSensitive();
  const [audience, setAudience] = useState('all'); const [subject, setSubject] = useState(''); const [body, setBody] = useState('');
  const [confirm, setConfirm] = useState(false); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['mail-audience', audience], queryFn: () => api.get(`/admin/mail-audience?audience=${audience}`) });
  const count: number = q.data?.count ?? 0;
  const label = (q.data?.audiences ?? []).find((a: any) => a.id === audience)?.label ?? '';
  const ready = subject.trim().length >= 3 && body.trim().length >= 5 && count > 0;
  async function send() {
    setBusy(true);
    try {
      await sensitive.run(() => api.post('/admin/mail-broadcast', { audience, subject, body, expected: count }), (r) => {
        toast(r.sentNow ? `${r.queued} e-mail${r.queued > 1 ? 's' : ''} remis au service d’envoi : suis l’avancement dans l’historique` : `${r.queued} e-mail${r.queued > 1 ? 's' : ''} conservé${r.queued > 1 ? 's' : ''} (aucun envoi configuré)`, 'success');
        setConfirm(false); setSubject(''); setBody(''); qc.invalidateQueries({ queryKey: ['mail-outbox'] }); qc.invalidateQueries({ queryKey: ['mail-broadcasts'] });
      });
    } catch (e) { toast(errMsg(e), 'error'); setConfirm(false); q.refetch(); } finally { setBusy(false); }
  }
  return (
    <div className="stack">
      {q.data && !q.data.configured && <div className="alert warning">Aucun service d’envoi n’est configuré (<code>BREVO_API_KEY</code> ou <code>SMTP_URL</code>) : les messages seront seulement conservés dans la file, sans partir.</div>}
      {q.data?.provider === 'brevo' && <div className="alert info">Le plan gratuit de Brevo est limité à 300 e-mails par jour : au-delà, les envois sont retardés puis réessayés.</div>}
      <div className="card stack">
        <Field label="Destinataires" hint={q.isLoading ? 'Calcul…' : `${count} adresse${count > 1 ? 's' : ''} (comptes actifs)`}>{(id) => <select id={id} className="select" value={audience} onChange={(e) => setAudience(e.target.value)}>{(q.data?.audiences ?? [{ id: 'all', label: 'Tous les comptes actifs' }]).map((a: any) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>}</Field>
        <TextField label="Objet" maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <Field label="Message" hint="Texte simple. Une signature de l’administration est ajoutée automatiquement.">{(id) => <textarea id={id} className="textarea" rows={9} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <div className="row"><Button variant="primary" disabled={!ready} onClick={() => setConfirm(true)}>{audience === 'me' ? 'M’envoyer un essai' : 'Envoyer…'}</Button></div>
      </div>
      {confirm && (
        <Modal title="Confirmer l’envoi" onClose={() => setConfirm(false)} footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Annuler</Button><Button variant="primary" loading={busy} onClick={send}>Envoyer à {count}</Button></>}>
          <div className="stack"><p>Tu vas envoyer « <strong>{subject}</strong> » à <strong>{count}</strong> adresse{count > 1 ? 's' : ''} ({label}). Un e-mail parti ne peut pas être rappelé.</p></div>
        </Modal>
      )}
      <BroadcastHistory />
      {sensitive.modal}
    </div>
  );
}

function Mail() {
  const q = useQuery({ queryKey: ['mail-outbox'], queryFn: () => api.get('/admin/mail-outbox') });
  return (
    <div className="stack"><div className="alert info">Sans envoi configuré (variable <code>BREVO_API_KEY</code> ou <code>SMTP_URL</code>), les e-mails sont conservés ici au statut « dev » et ne sont pas envoyés.</div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Date</th><th>Destinataire</th><th>Objet</th><th>Statut</th><th>Erreur</th></tr></thead><tbody>{q.data?.map((m: any) => <tr key={m.id}><td className="small">{fmtDateTime(m.created_at)}</td><td>{m.to_email}</td><td>{m.subject}</td><td><Badge kind={m.status === 'sent' ? 'success' : m.status === 'failed' ? 'danger' : 'warning'}>{m.status}</Badge></td><td className="small muted">{m.last_error ? `${m.last_error} (essai ${m.attempts})` : '—'}</td></tr>)}</tbody></table></div></div>
  );
}
