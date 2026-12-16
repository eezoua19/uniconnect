import { useState } from 'react';
import { accentProblem } from '../../lib/accent';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtDateTime, relative } from '../../lib/api';
import { roleLabel } from '../../app/Shell';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { useSensitive } from './Admin';
import { BrandEditor } from './BrandEditor';

export function SuperAdminHome() {
  const [tab, setTab] = useState<'security' | 'audit' | 'rbac' | 'roles' | 'academic' | 'brand' | 'settings'>('security');
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Super administration" title="Gouvernance de la plateforme" subtitle="Toute action sensible est confirmée par mot de passe et inscrite dans un journal d’audit chaîné." />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'security', label: 'Sécurité' }, { id: 'audit', label: 'Journal d’audit' }, { id: 'rbac', label: 'Rôles et permissions' }, { id: 'roles', label: 'Administrateurs' }, { id: 'academic', label: 'Organisation et années' }, { id: 'brand', label: 'Identité visuelle' }, { id: 'settings', label: 'Paramètres' }]} />
      {tab === 'security' && <Security />}{tab === 'audit' && <Audit />}{tab === 'rbac' && <Rbac />}{tab === 'roles' && <Admins />}{tab === 'academic' && <Academic />}{tab === 'brand' && <BrandEditor />}{tab === 'settings' && <Settings />}
    </div>
  );
}

function Backups() {
  const qc = useQueryClient(); const toast = useToast(); const { run, modal } = useSensitive();
  const q = useQuery({ queryKey: ['backups'], queryFn: () => api.get('/superadmin/backups') });
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await run(() => api.post('/superadmin/backups'), () => { toast('Sauvegarde créée et enregistrée', 'success'); qc.invalidateQueries({ queryKey: ['backups'] }); }); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); } };
  const last = q.data?.find((b: any) => b.status === 'ok');
  const stale = !last || Date.now() - Date.parse(last.created_at) > 48 * 3600_000;
  return (
    <div className="card"><div className="card-head"><h4>Sauvegardes de la base</h4><Button size="sm" variant="primary" loading={busy} onClick={go}>Sauvegarder maintenant</Button></div>
      {stale && <div className="alert warning small" style={{ marginBottom: 10 }}>{last ? `Dernière sauvegarde réussie il y a plus de 48 h (${fmtDateTime(last.created_at)}).` : 'Aucune sauvegarde réussie enregistrée.'} Planifiez « npm run backup » (voir le guide de maintenance).</div>}
      {q.data?.length ? q.data.slice(0, 6).map((b: any) => <div key={b.id} className="list-row" style={{ padding: '8px 0' }}><Badge kind={b.status === 'ok' ? 'success' : 'danger'}>{b.status === 'ok' ? 'OK' : 'Échec'}</Badge><div className="grow small"><span className="mono">{b.file_name}</span><div className="faint">{fmtDateTime(b.created_at)}{b.size ? ` · ${Math.round(b.size / 1024)} Ko` : ''}{b.created_by ? ` · ${b.created_by}` : ' · planifiée'}</div></div></div>) : <p className="muted small">Aucune sauvegarde.</p>}
      <p className="small faint" style={{ marginTop: 8 }}>La restauration se fait serveur arrêté : « npm run restore -w server -- fichier.db » (empreinte SHA-256 et intégrité vérifiées, copie de sécurité automatique).</p>
      {modal}
    </div>
  );
}

function Security() {
  const q = useQuery({ queryKey: ['sec'], queryFn: () => api.get('/superadmin/security/alerts') });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data;
  return (
    <div className="stack">
      <Backups />
      <div className={`alert ${s.chain.ok ? 'success' : 'error'}`}><I.shield size={18} /><div>{s.chain.ok ? <>Intégrité du journal d’audit vérifiée : {s.chain.checked} entrée{s.chain.checked > 1 ? 's' : ''}.</> : <><strong>Altération détectée</strong> à partir de l’entrée n° {s.chain.brokenAt}. Enquêtez immédiatement.</>}</div></div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card"><h4 style={{ marginBottom: 10 }}>Actions critiques récentes</h4>{s.criticalAudit.length === 0 ? <p className="muted small">Aucune.</p> : s.criticalAudit.map((a: any, i: number) => <div key={i} className="list-row"><Badge kind="danger">critique</Badge><div className="grow small"><strong className="mono">{a.action}</strong><div className="faint">{a.actor ?? 'Système'} · {relative(a.at)}</div></div></div>)}</div>
        <div className="card"><h4 style={{ marginBottom: 10 }}>Connexions échouées récentes</h4>{s.recentFailedLogins.length === 0 ? <p className="muted small">Aucune.</p> : s.recentFailedLogins.slice(0, 8).map((l: any, i: number) => <div key={i} className="small" style={{ marginBottom: 6 }}><strong>{l.email}</strong> · {l.reason} · <span className="faint">{l.ip} · {relative(l.created_at)}</span></div>)}</div>
        <div className="card"><h4 style={{ marginBottom: 10 }}>Comptes verrouillés</h4>{s.lockedAccounts.length === 0 ? <p className="muted small">Aucun.</p> : s.lockedAccounts.map((u: any) => <div key={u.id} className="small">{u.first_name} {u.last_name} — jusqu’à {fmtDateTime(u.locked_until)}</div>)}</div>
        <div className="card"><h4 style={{ marginBottom: 10 }}>Présences suspectes</h4>{s.suspiciousAttendance.length === 0 ? <p className="muted small">Aucune.</p> : s.suspiciousAttendance.map((a: any, i: number) => <div key={i} className="small" style={{ marginBottom: 6 }}><strong>{a.title}</strong> — {a.flag_reason}</div>)}</div>
      </div>
    </div>
  );
}

function Audit() {
  const [severity, setSeverity] = useState(''); const [action, setAction] = useState('');
  const q = useQuery({ queryKey: ['audit', severity, action], queryFn: () => api.get(`/superadmin/audit?limit=150&severity=${severity}&action=${encodeURIComponent(action)}`) });
  const verify = useMutation({ mutationFn: () => api.get('/superadmin/audit/verify') });
  const toast = useToast();
  return (
    <div className="stack">
      <div className="row wrap spread"><div className="row wrap"><select className="select" style={{ width: 160 }} aria-label="Gravité" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">Toutes gravités</option><option value="info">Info</option><option value="warning">Avertissement</option><option value="critical">Critique</option></select><input className="input" style={{ width: 240 }} aria-label="Préfixe d’action" placeholder="Action (ex. auth., superadmin.)" value={action} onChange={(e) => setAction(e.target.value)} /></div>
        <Button loading={verify.isPending} onClick={() => verify.mutate(undefined, { onSuccess: (r: any) => toast(r.ok ? `Chaîne intègre (${r.checked} entrées)` : `ALTÉRATION à l’entrée ${r.brokenAt}`, r.ok ? 'success' : 'error') })}><I.shield size={15} /> Vérifier l’intégrité</Button></div>
      {q.isLoading ? <ListSkeleton /> : q.error ? <ErrorBox error={q.error} /> : <div className="table-wrap"><table className="table"><thead><tr><th>Date</th><th>Acteur</th><th>Action</th><th>Cible</th><th>Gravité</th><th>IP</th></tr></thead>
        <tbody>{q.data.map((a: any) => <tr key={a.id}><td className="small mono" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(a.at)}</td><td>{a.actor ?? <span className="faint">Système</span>}</td><td className="mono small">{a.action}{a.details && <div className="faint" style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={JSON.stringify(a.details)}>{JSON.stringify(a.details)}</div>}</td><td className="small">{a.entity}{a.entity_id ? ` #${a.entity_id}` : ''}</td><td><Badge kind={a.severity === 'critical' ? 'danger' : a.severity === 'warning' ? 'warning' : undefined}>{a.severity}</Badge></td><td className="mono small">{a.ip}</td></tr>)}</tbody></table></div>}
      <p className="small faint">Le journal est en ajout seul : des déclencheurs SQL interdisent toute modification ou suppression, et chaque entrée contient l’empreinte de la précédente.</p>
    </div>
  );
}

function Rbac() {
  const qc = useQueryClient(); const toast = useToast(); const { run, modal } = useSensitive();
  const q = useQuery({ queryKey: ['rbac'], queryFn: () => api.get('/superadmin/rbac') });
  const [role, setRole] = useState('admin');
  const [draft, setDraft] = useState<Set<string> | null>(null);
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const { roles, permissions, rolePermissions } = q.data;
  const current = draft ?? new Set<string>(rolePermissions.filter((r: any) => r.role === role).map((r: any) => r.permission));
  const modules = [...new Set(permissions.map((p: any) => p.module))] as string[];
  const toggle = (code: string) => { const n = new Set(current); if (n.has(code)) n.delete(code); else n.add(code); setDraft(n); };
  const save = () => run(() => api.put(`/superadmin/roles/${role}/permissions`, { permissions: [...current] }), () => { toast('Permissions du rôle mises à jour (action critique journalisée)', 'success'); setDraft(null); qc.invalidateQueries({ queryKey: ['rbac'] }); }).catch((e) => toast(errMsg(e), 'error'));
  return (
    <div className="stack">
      <div className="row wrap spread"><div className="segmented" role="group" aria-label="Rôle">{roles.filter((r: any) => r.code !== 'superadmin').map((r: any) => <button key={r.code} aria-pressed={role === r.code} onClick={() => { setRole(r.code); setDraft(null); }}>{r.name}</button>)}</div><div className="row">{draft && <Button variant="ghost" onClick={() => setDraft(null)}>Annuler</Button>}<Button variant="primary" disabled={!draft} onClick={save}>Enregistrer les permissions</Button></div></div>
      <div className="alert info small">Les permissions du Super Administrateur sont fixes. Un administrateur ne reçoit aucun privilège par défaut en dehors de ce tableau ; vous pouvez aussi affiner les droits d’une personne dans l’onglet « Administrateurs ».</div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>{modules.map((m) => <div key={m} className="card"><div className="eyebrow" style={{ marginBottom: 8 }}>{m}</div>{permissions.filter((p: any) => p.module === m).map((p: any) => <label key={p.code} className="check" style={{ marginBottom: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={current.has(p.code)} onChange={() => toggle(p.code)} style={{ marginTop: 3 }} /><span><span className="mono small">{p.code}</span>{p.sensitive ? <> <Badge kind="warning">sensible</Badge></> : null}<div className="small muted">{p.description}</div></span></label>)}</div>)}</div>
      {modal}
    </div>
  );
}

function Admins() {
  const qc = useQueryClient(); const toast = useToast(); const { run, modal } = useSensitive();
  const [q, setQ] = useState('');
  const users = useQuery({ queryKey: ['super-users', q], queryFn: () => api.get(`/admin/users?q=${encodeURIComponent(q)}`) });
  const [editing, setEditing] = useState<any>(null); const [perms, setPerms] = useState<any>(null);
  return (
    <div className="stack">
      <input className="input" style={{ maxWidth: 320 }} placeholder="Rechercher une personne…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="table-wrap"><table className="table"><thead><tr><th>Personne</th><th>Rôles</th><th>MFA</th><th /></tr></thead><tbody>{users.data?.users.map((u: any) => <tr key={u.id}><td><strong>{u.first_name} {u.last_name}</strong><div className="small faint">{u.email}</div></td><td>{u.roles.map((r: string) => <Badge key={r} kind={r === 'superadmin' ? 'official' : r === 'admin' ? 'accent' : undefined}>{roleLabel(r)}</Badge>)}</td><td>{u.mfa_enabled ? <Badge kind="success">Active</Badge> : <span className="faint">—</span>}</td><td><div className="row"><Button size="sm" onClick={() => setEditing(u)}>Rôles</Button><Button size="sm" variant="ghost" onClick={() => setPerms(u)}>Permissions fines</Button></div></td></tr>)}</tbody></table></div>
      {editing && <RolesModal user={editing} run={run} onClose={() => setEditing(null)} onDone={() => { setEditing(null); qc.invalidateQueries({ queryKey: ['super-users'] }); toast('Rôles mis à jour (action critique journalisée)', 'success'); }} />}
      {perms && <UserPermsModal user={perms} run={run} onClose={() => setPerms(null)} />}
      {modal}
    </div>
  );
}

function RolesModal({ user, run, onClose, onDone }: { user: any; run: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(user.roles);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await run(() => api.put(`/superadmin/users/${user.id}/roles`, { roles: sel }), () => onDone()); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); } };
  return (
    <Modal title={`Rôles de ${user.first_name} ${user.last_name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={busy} disabled={!sel.length} onClick={go}>Appliquer</Button></>}>
      <div className="stack"><div className="alert warning small">Changer un rôle modifie immédiatement les accès de la personne. La promotion Super Administrateur est limitée en nombre, notifiée et auditée.</div>
        {['student', 'teacher', 'secretary', 'communication', 'officer', 'admin', 'superadmin'].map((r) => <label key={r} className="check"><input type="checkbox" checked={sel.includes(r)} onChange={(e) => setSel(e.target.checked ? [...sel, r] : sel.filter((x) => x !== r))} /> {roleLabel(r)}</label>)}</div>
    </Modal>
  );
}

function UserPermsModal({ user, run, onClose }: { user: any; run: any; onClose: () => void }) {
  const toast = useToast();
  const rbac = useQuery({ queryKey: ['rbac'], queryFn: () => api.get('/superadmin/rbac') });
  const [grants, setGrants] = useState<string[]>([]); const [denies, setDenies] = useState<string[]>([]);
  const go = async () => { try { await run(() => api.put(`/superadmin/users/${user.id}/permissions`, { grants, denies }), () => { toast('Permissions individuelles enregistrées', 'success'); onClose(); }); } catch (e) { toast(errMsg(e), 'error'); } };
  return (
    <Modal title={`Permissions fines — ${user.first_name} ${user.last_name}`} wide onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={go}>Enregistrer</Button></>}>
      <p className="muted small" style={{ marginBottom: 12 }}>Ajoutez (+) ou retirez (−) des droits en plus de ceux du rôle. Cet enregistrement remplace les exceptions individuelles précédentes.</p>
      <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}><table className="table"><thead><tr><th>Permission</th><th>+ Accorder</th><th>− Retirer</th></tr></thead><tbody>{rbac.data?.permissions.map((p: any) => <tr key={p.code}><td><span className="mono small">{p.code}</span><div className="small muted">{p.description}</div></td><td><input type="checkbox" aria-label={`Accorder ${p.code}`} checked={grants.includes(p.code)} onChange={(e) => setGrants(e.target.checked ? [...grants, p.code] : grants.filter((x) => x !== p.code))} /></td><td><input type="checkbox" aria-label={`Retirer ${p.code}`} checked={denies.includes(p.code)} onChange={(e) => setDenies(e.target.checked ? [...denies, p.code] : denies.filter((x) => x !== p.code))} /></td></tr>)}</tbody></table></div>
    </Modal>
  );
}

function Academic() {
  const qc = useQueryClient(); const toast = useToast(); const { run, modal } = useSensitive();
  const q = useQuery({ queryKey: ['academic'], queryFn: () => api.get('/superadmin/academic') });
  const [newYear, setNewYear] = useState(false); const [add, setAdd] = useState<string | null>(null);
  const activate = async (id: number, label: string) => { if (!confirm(`Passer à l’année ${label} ? L’historique des années précédentes est conservé.`)) return; try { await run(() => api.post(`/superadmin/academic/years/${id}/activate`), () => { toast('Année académique activée', 'success'); qc.invalidateQueries(); }); } catch (e) { toast(errMsg(e), 'error'); } };
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  const Section = ({ title, entity, items, render }: { title: string; entity: string; items: any[]; render: (i: any) => React.ReactNode }) => (
    <div className="card"><div className="card-head"><h4>{title}</h4><Button size="sm" onClick={() => setAdd(entity)}><I.plus size={14} /> Ajouter</Button></div>{items.length === 0 ? <p className="muted small">Aucun élément.</p> : items.map((i) => <div key={i.id} className="list-row" style={{ padding: '8px 0' }}>{render(i)}</div>)}</div>
  );
  return (
    <div className="stack">
      <div className="card"><div className="card-head"><h4>Années académiques</h4><Button size="sm" onClick={() => setNewYear(true)}><I.plus size={14} /> Nouvelle année</Button></div>{d.years.map((y: any) => <div key={y.id} className="list-row"><div className="grow"><strong>{y.label}</strong><div className="small muted">{fmtDate(y.starts_on)} → {fmtDate(y.ends_on)}</div></div>{y.is_current ? <Badge kind="success" dot>Courante</Badge> : <Button size="sm" onClick={() => activate(y.id, y.label)}>Activer</Button>}</div>)}</div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <Section title="Facultés" entity="faculty" items={d.faculties} render={(i) => <><strong className="mono">{i.code}</strong> {i.name}</>} />
        <Section title="Départements" entity="department" items={d.departments} render={(i) => <><strong className="mono">{i.code}</strong> {i.name}</>} />
        <Section title="Filières" entity="program" items={d.programs} render={(i) => <><strong className="mono">{i.code}</strong> {i.name}</>} />
        <Section title="Salles" entity="room" items={d.rooms} render={(i) => <><strong className="mono">{i.code}</strong> {i.name} <span className="faint">({i.capacity} pl.)</span></>} />
        <Section title="Matières" entity="subject" items={d.subjects} render={(i) => <><strong className="mono">{i.code}</strong> {i.name} <span className="faint">{i.program_code} {i.level_code}</span></>} />
        <Section title="Services" entity="service" items={d.services} render={(i) => <><strong className="mono">{i.code}</strong> {i.name}</>} />
      </div>
      {newYear && <YearModal run={run} onClose={() => setNewYear(false)} />}
      {add && <AddEntity entity={add} refs={d} run={run} onClose={() => setAdd(null)} />}
      {modal}
    </div>
  );
}

function YearModal({ run, onClose }: { run: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ label: '', starts_on: '', ends_on: '', make_current: false });
  const go = async () => { try { await run(() => api.post('/superadmin/academic/years', f), () => { toast('Année créée', 'success'); qc.invalidateQueries({ queryKey: ['academic'] }); onClose(); }); } catch (e) { toast(errMsg(e), 'error'); } };
  return (
    <Modal title="Nouvelle année académique" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={!f.label || !f.starts_on || !f.ends_on} onClick={go}>Créer</Button></>}>
      <div className="stack"><TextField label="Libellé" placeholder="2026-2027" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /><div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Début" type="date" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /><TextField label="Fin" type="date" value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></div><label className="check"><input type="checkbox" checked={f.make_current} onChange={(e) => setF({ ...f, make_current: e.target.checked })} /> En faire l’année courante</label></div>
    </Modal>
  );
}

const FIELDS: Record<string, { key: string; label: string; type?: string; ref?: string }[]> = {
  faculty: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Nom' }],
  department: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Nom' }, { key: 'faculty_id', label: 'Faculté', ref: 'faculties' }],
  program: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Nom' }, { key: 'department_id', label: 'Département', ref: 'departments' }, { key: 'description', label: 'Description' }],
  room: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Nom' }, { key: 'capacity', label: 'Capacité', type: 'number' }],
  subject: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Nom' }, { key: 'program_id', label: 'Filière', ref: 'programs' }, { key: 'level_id', label: 'Niveau', ref: 'levels' }, { key: 'credits', label: 'Crédits', type: 'number' }],
  service: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Nom' }, { key: 'description', label: 'Description' }, { key: 'hours', label: 'Horaires' }, { key: 'sla_hours', label: 'Délai cible (h)', type: 'number' }],
};
function AddEntity({ entity, refs, run, onClose }: { entity: string; refs: any; run: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState<Record<string, any>>({});
  const go = async () => { try { await run(() => api.post(`/superadmin/academic/${entity}`, f), () => { toast('Ajouté', 'success'); qc.invalidateQueries({ queryKey: ['academic'] }); onClose(); }); } catch (e) { toast(errMsg(e), 'error'); } };
  return (
    <Modal title="Ajouter" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={go}>Ajouter</Button></>}>
      <div className="stack">{FIELDS[entity].map((fl) => fl.ref ? <Field key={fl.key} label={fl.label}>{(id) => <select id={id} className="select" value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })}><option value="">Choisir…</option>{refs[fl.ref!].map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}</Field> : <TextField key={fl.key} label={fl.label} type={fl.type} value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })} />)}</div>
    </Modal>
  );
}

function Settings() {
  const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api.get('/superadmin/settings') });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const save = useMutation({ mutationFn: () => api.put('/superadmin/settings', draft), onSuccess: () => { toast('Paramètres enregistrés', 'success'); setDraft({}); qc.invalidateQueries({ queryKey: ['settings'] }); qc.invalidateQueries({ queryKey: ['theme'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data; const val = (k: string, d = '') => draft[k] ?? s.settings[k] ?? d;
  const set = (k: string) => (e: any) => setDraft({ ...draft, [k]: e.target.value });
  return (
    <div className="stack" style={{ maxWidth: 780 }}>
      <div className="card stack"><h4>Établissement</h4><div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Nom de l’établissement" value={val('institution.name')} onChange={set('institution.name')} /><TextField label="Sigle" value={val('institution.short')} onChange={set('institution.short')} /></div></div>
      <div className="card stack"><h4>Couleur principale de l’établissement</h4>
        <p className="small muted">Appliquée aux boutons, liens et éléments actifs de toute l’application, y compris la page de connexion. Elle n’est acceptée que si le texte reste lisible (contraste vérifié en thème clair et sombre).</p>
        <div className="row wrap" style={{ alignItems: 'end' }}>
          <Field label="Choisir une couleur">{(id) => <input id={id} type="color" className="color-input" value={/^#[0-9a-fA-F]{6}$/.test(val('brand.accent')) ? val('brand.accent') : '#1A52B8'} onChange={set('brand.accent')} />}</Field>
          <TextField label="Code couleur" value={val('brand.accent')} placeholder="#1A52B8" onChange={set('brand.accent')} error={val('brand.accent') ? accentProblem(val('brand.accent')) ?? undefined : undefined} hint="Laissez vide pour la couleur d’origine" />
          <Button variant="ghost" onClick={() => setDraft({ ...draft, 'brand.accent': '' })}>Revenir à la couleur d’origine</Button>
        </div>
      </div>
      <div className="card stack"><h4>Informations légales (affichées sur les pages publiques)</h4>
        <p className="small muted">Ces informations apparaissent dans la politique de confidentialité et les conditions d’utilisation. Renseignez uniquement des informations exactes : tant qu’un champ est vide, la page publique l’indique comme « non renseigné ».</p>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <TextField label="Organisme éditeur" value={val('legal.publisher')} onChange={set('legal.publisher')} hint="Par défaut : le nom de l’établissement" />
          <TextField label="Représentant légal" value={val('legal.representative')} onChange={set('legal.representative')} />
          <TextField label="Adresse postale" value={val('legal.address')} onChange={set('legal.address')} />
          <TextField label="Adresse e-mail de contact" type="email" value={val('legal.email')} onChange={set('legal.email')} />
          <TextField label="Téléphone" value={val('legal.phone')} onChange={set('legal.phone')} />
          <TextField label="Hébergeur du site" value={val('legal.host')} onChange={set('legal.host')} hint="Nom et pays de l’hébergeur" />
          <TextField label="E-mail du délégué à la protection des données" type="email" value={val('legal.dpo_email')} onChange={set('legal.dpo_email')} hint="Facultatif" />
        </div>
        <TextField label="Avertissement en tête des pages légales" value={val('legal.notice')} onChange={set('legal.notice')} hint="Ex. : projet étudiant, non officiel. Laissez vide pour ne rien afficher." /></div>
      <div className="card stack"><h4>Données de démonstration</h4>
        <p className="small muted">Tant que la base contient des exemples (annonces, offres, événements), une pastille « Démo » s’affiche en haut de l’application. Passez à « Non » une fois les contenus d’exemple remplacés par des informations réelles.</p>
        <Field label="Contenus de démonstration présents">{(id) => <select id={id} className="select" value={val('demo.mode', 'false')} onChange={set('demo.mode')}><option value="true">Oui (pastille « Démo » visible)</option><option value="false">Non</option></select>}</Field></div>
      <div className="card stack"><h4>Plan du campus (UniMap)</h4><div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Largeur du plan" type="number" value={val('map.width', '1000')} onChange={set('map.width')} /><TextField label="Hauteur du plan" type="number" value={val('map.height', '640')} onChange={set('map.height')} /><TextField label="Mètres par unité" type="number" step="0.01" value={val('map.metres_per_unit', '0.5')} onChange={set('map.metres_per_unit')} hint="Échelle utilisée pour calculer les distances d’itinéraire" /><Field label="Plan configuré">{(id) => <select id={id} className="select" value={val('map.configured', 'false')} onChange={set('map.configured')}><option value="true">Oui</option><option value="false">Non (affiche un avertissement)</option></select>}</Field></div></div>
      <div className="row"><Button variant="primary" loading={save.isPending} disabled={!Object.keys(draft).length} onClick={() => save.mutate()}>Enregistrer</Button></div>
      <div className="card stack"><h4>Services externes (lecture seule — configurés par variables d’environnement)</h4>
        <div className="row spread"><span>Assistant IA</span><Badge kind={s.ai.configured ? 'success' : 'warning'} dot>{s.ai.configured ? `${s.ai.provider} · ${s.ai.model || 'modèle par défaut'} · quota ${s.ai.dailyQuotaStudent} (étudiants) · ${s.ai.dailyQuota} (personnel) par jour` : 'Non configuré — recherche documentaire'}</Badge></div>
        <div className="row spread"><span>Envoi d’e-mails (SMTP)</span><Badge kind={s.smtp.configured ? 'success' : 'warning'} dot>{s.smtp.configured ? 'Configuré' : 'Non configuré — file locale'}</Badge></div>
        <div className="row spread"><span>Inscriptions étudiantes</span><Badge kind={s.registration.open ? 'accent' : undefined}>{s.registration.open ? `Ouvertes${s.registration.domain ? ` (@${s.registration.domain})` : ''}` : 'Fermées'}</Badge></div>
        <div className="row spread"><span>Super administrateurs maximum</span><strong>{s.limits.maxSuperadmins}</strong></div>
        <p className="small faint">Les clés API et secrets ne sont jamais exposés dans l’interface.</p></div>
      <Audience />
    </div>
  );
}

function Audience() {
  const q = useQuery({ queryKey: ['audience'], queryFn: () => api.get('/superadmin/audience?days=30') });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const a = q.data; const max = Math.max(1, ...a.bySection.map((r: any) => r.hits));
  return (
    <div className="card stack"><h4>Mesure d’audience (30 derniers jours)</h4>
      <p className="small muted">{a.note}</p>
      <div className="row spread"><span>Pages vues</span><strong>{a.total}</strong></div>
      {a.bySection.length === 0 ? <p className="small muted">Aucune page vue enregistrée : personne n’a encore accepté la mesure d’audience.</p> : (
        <table className="table"><thead><tr><th scope="col">Section</th><th scope="col">Pages vues</th><th scope="col"><span className="sr-only">Part</span></th></tr></thead>
          <tbody>{a.bySection.map((r: any) => <tr key={r.path}><td><code>{r.path === '/' ? '/ (accueil)' : r.path}</code></td><td>{r.hits}</td><td style={{ width: '45%' }}><div className="progress" aria-hidden="true"><span style={{ width: `${(r.hits / max) * 100}%` }} /></div></td></tr>)}</tbody></table>
      )}
    </div>
  );
}
