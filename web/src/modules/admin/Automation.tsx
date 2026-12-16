import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDateTime } from '../../lib/api';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';

interface Meta {
  events: { code: string; label: string; fields: { key: string; label: string; kind: 'user' | 'text' | 'id' }[] }[];
  categories: { code: string; label: string }[];
  roles: string[];
  limits: { maxRecipients: number; maxRunsPerHour: number };
  system: { event: string; action: string }[];
}
const ROLE_LABEL: Record<string, string> = { student: 'Étudiants', teacher: 'Enseignants', secretary: 'Secrétariats', communication: 'Service communication', officer: 'Scolarité', admin: 'Administrateurs' };
const OP_LABEL = { eq: 'est égal à', neq: 'est différent de', contains: 'contient' } as const;
const PRIORITY_LABEL = { low: 'Secondaire', normal: 'Normale', high: 'Urgente' } as const;

const blank = { name: '', event: '', conditions: [] as { field: string; op: 'eq' | 'neq' | 'contains'; value: string }[], audience: { type: 'concerned', field: '' } as any, category: 'campus', title_tpl: '', body_tpl: '', link_tpl: '', priority: 'normal', enabled: true };

function audienceLabel(a: any, meta: Meta, event: string) {
  if (a.type === 'concerned') return `la personne concernée (${meta.events.find((e) => e.code === event)?.fields.find((f) => f.key === a.field)?.label ?? a.field})`;
  if (a.type === 'role') return ROLE_LABEL[a.role] ?? a.role;
  if (a.type === 'permission') return `les titulaires du droit « ${a.permission} »`;
  return 'les étudiants ciblés (filière, niveau ou groupe)';
}

export function AutomationPage() {
  const [tab, setTab] = useState<'rules' | 'runs' | 'system'>('rules');
  const meta = useQuery<Meta>({ queryKey: ['automation-meta'], queryFn: () => api.get('/automation/meta'), staleTime: 300_000 });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Administration" title="Automatisations" subtitle="Quand un événement se produit dans UniConnect, prévenir automatiquement les bonnes personnes. Chaque exécution est tracée." />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'rules', label: 'Mes règles' }, { id: 'runs', label: 'Historique' }, { id: 'system', label: 'Automatismes intégrés' }]} />
      {meta.isLoading && <ListSkeleton />}
      {meta.error && <ErrorBox error={meta.error} retry={() => meta.refetch()} />}
      {meta.data && tab === 'rules' && <Rules meta={meta.data} />}
      {meta.data && tab === 'runs' && <Runs />}
      {meta.data && tab === 'system' && (
        <div className="card stack">
          <p className="small muted">Ces automatismes font partie de la plateforme et ne se modifient pas ici ; ils sont listés pour que rien ne se passe en secret.</p>
          <div className="divider-list">{meta.data.system.map((s) => <div className="list-row" key={s.event}><div className="grow"><strong>{s.event}</strong><div className="small muted">{s.action}</div></div></div>)}</div>
        </div>
      )}
    </div>
  );
}

function Rules({ meta }: { meta: Meta }) {
  const toast = useToast(); const qc = useQueryClient();
  const q = useQuery<any[]>({ queryKey: ['automation-rules'], queryFn: () => api.get('/automation/rules') });
  const [edit, setEdit] = useState<any | null>(null);
  const [test, setTest] = useState<any | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['automation-rules'] });
  const toggle = useMutation({ mutationFn: (r: any) => api.patch(`/automation/rules/${r.id}/enabled`, { enabled: !r.enabled }), onSuccess: refresh, onError: (e) => toast(errMsg(e), 'error') });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/automation/rules/${id}`), onSuccess: () => { toast('Règle supprimée', 'success'); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return (
    <div className="stack">
      <div className="row spread wrap"><p className="small muted" style={{ margin: 0, maxWidth: '60ch' }}>Limites de sécurité : {meta.limits.maxRecipients} destinataires au plus par exécution, {meta.limits.maxRunsPerHour} exécutions par règle et par heure. Les préférences et plages de silence de chacun sont respectées.</p><Button variant="primary" onClick={() => setEdit({ ...blank })}>Nouvelle règle</Button></div>
      {!q.data?.length && <Empty title="Aucune règle">Créez votre première règle, par exemple : quand un objet perdu est récupéré, prévenir son déclarant.</Empty>}
      <div className="stack">{q.data?.map((r) => (
        <div className="card" key={r.id}>
          <div className="row spread wrap">
            <div style={{ minWidth: 0 }}>
              <div className="row wrap"><strong>{r.name}</strong><Badge kind={r.enabled ? 'success' : undefined} dot>{r.enabled ? 'Active' : 'Désactivée'}</Badge><Badge>{PRIORITY_LABEL[r.priority as keyof typeof PRIORITY_LABEL]}</Badge></div>
              <div className="small muted" style={{ marginTop: 4 }}>Quand : {meta.events.find((e) => e.code === r.event)?.label ?? r.event}{r.conditions.length ? ` (${r.conditions.map((c: any) => `${meta.events.find((e) => e.code === r.event)?.fields.find((f) => f.key === c.field)?.label ?? c.field} ${OP_LABEL[c.op as keyof typeof OP_LABEL]} « ${c.value} »`).join(' et ')})` : ''}</div>
              <div className="small muted">Alors : prévenir {audienceLabel(r.audience, meta, r.event)} — « {r.title_tpl} »</div>
              <div className="small faint">{r.runs_done} exécution(s){r.last_run ? ` · dernière : ${fmtDateTime(r.last_run)}` : ''}</div>
            </div>
            <div className="row">
              <Button size="sm" onClick={() => setTest(r)}>Tester</Button>
              <Button size="sm" onClick={() => setEdit(r)}>Modifier</Button>
              <Button size="sm" onClick={() => toggle.mutate(r)}>{r.enabled ? 'Désactiver' : 'Activer'}</Button>
              <Button size="sm" variant="danger" onClick={() => { if (confirm(`Supprimer la règle « ${r.name} » et son historique ?`)) del.mutate(r.id); }}>Supprimer</Button>
            </div>
          </div>
        </div>))}</div>
      {edit && <RuleForm meta={meta} initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      {test && <RuleTest meta={meta} rule={test} onClose={() => setTest(null)} />}
    </div>
  );
}

function RuleForm({ meta, initial, onClose, onSaved }: { meta: Meta; initial: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<any>({ ...initial, body_tpl: initial.body_tpl ?? '', link_tpl: initial.link_tpl ?? '' });
  const ev = meta.events.find((e) => e.code === f.event);
  const userFields = ev?.fields.filter((x) => x.kind === 'user') ?? [];
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name, event: f.event, conditions: f.conditions.filter((c: any) => c.field && c.value), audience: f.audience, category: f.category, title_tpl: f.title_tpl, body_tpl: f.body_tpl || null, link_tpl: f.link_tpl || null, priority: f.priority, enabled: f.enabled };
      return initial.id ? api.put(`/automation/rules/${initial.id}`, body) : api.post('/automation/rules', body);
    },
    onSuccess: () => { toast('Règle enregistrée', 'success'); onSaved(); }, onError: (e) => toast(errMsg(e), 'error'),
  });
  const setEvent = (code: string) => setF({ ...f, event: code, conditions: [], audience: { type: 'concerned', field: meta.events.find((e) => e.code === code)?.fields.find((x) => x.kind === 'user')?.key ?? '' } });
  const setAud = (patch: any) => setF({ ...f, audience: { ...f.audience, ...patch } });
  const setAudType = (type: string) => setF({ ...f, audience: type === 'concerned' ? { type, field: userFields[0]?.key ?? '' } : type === 'role' ? { type, role: 'student' } : type === 'permission' ? { type, permission: 'support.handle' } : { type } });
  const cond = f.conditions[0];
  const ok = f.name.trim().length >= 3 && f.event && f.title_tpl.trim().length >= 3 && (f.audience.type !== 'concerned' || f.audience.field);
  return (
    <Modal title={initial.id ? 'Modifier la règle' : 'Nouvelle règle'} onClose={onClose} wide footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={!ok} loading={save.isPending} onClick={() => save.mutate()}>Enregistrer</Button></>}>
      <div className="stack">
        <TextField label="Nom de la règle" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label="Quand…">{(id) => <select id={id} className="select" value={f.event} onChange={(e) => setEvent(e.target.value)}><option value="">Choisir un événement…</option>{meta.events.map((e) => <option key={e.code} value={e.code}>{e.label}</option>)}</select>}</Field>
        {ev && (
          <>
            <div className="grid cols-3" style={{ ['--gap' as any]: '10px' }}>
              <Field label="Condition (facultative)">{(id) => <select id={id} className="select" value={cond?.field ?? ''} onChange={(e) => setF({ ...f, conditions: e.target.value ? [{ field: e.target.value, op: cond?.op ?? 'eq', value: cond?.value ?? '' }] : [] })}><option value="">Aucune</option>{ev.fields.filter((x) => x.kind !== 'id').map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>}</Field>
              <Field label="Opérateur">{(id) => <select id={id} className="select" disabled={!cond} value={cond?.op ?? 'eq'} onChange={(e) => setF({ ...f, conditions: [{ ...cond, op: e.target.value }] })}>{Object.entries(OP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
              <TextField label="Valeur" disabled={!cond} value={cond?.value ?? ''} onChange={(e) => setF({ ...f, conditions: [{ ...cond, value: e.target.value }] })} />
            </div>
            <div className="grid cols-2" style={{ ['--gap' as any]: '10px' }}>
              <Field label="…alors prévenir">{(id) => <select id={id} className="select" value={f.audience.type} onChange={(e) => setAudType(e.target.value)}>{userFields.length > 0 && <option value="concerned">La personne concernée</option>}<option value="students">Des étudiants (filière, niveau, groupe)</option><option value="role">Tous les membres d’un rôle</option><option value="permission">Les titulaires d’un droit</option></select>}</Field>
              {f.audience.type === 'concerned' && <Field label="Qui exactement ?">{(id) => <select id={id} className="select" value={f.audience.field} onChange={(e) => setAud({ field: e.target.value })}>{userFields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>}</Field>}
              {f.audience.type === 'role' && <Field label="Rôle">{(id) => <select id={id} className="select" value={f.audience.role} onChange={(e) => setAud({ role: e.target.value })}>{meta.roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}</select>}</Field>}
              {f.audience.type === 'permission' && <TextField label="Code du droit" value={f.audience.permission} onChange={(e) => setAud({ permission: e.target.value })} hint="Exemple : support.handle" />}
              {f.audience.type === 'students' && <p className="small muted" style={{ alignSelf: 'end' }}>Indiquez le n° de groupe, de niveau ou de filière ci-dessous.</p>}
            </div>
            {f.audience.type === 'students' && (
              <div className="grid cols-3" style={{ ['--gap' as any]: '10px' }}>
                {(['program_id', 'level_id', 'group_id'] as const).map((k) => <TextField key={k} label={{ program_id: 'N° de filière', level_id: 'N° de niveau', group_id: 'N° de groupe' }[k]} inputMode="numeric" value={f.audience[k] ?? ''} onChange={(e) => setAud({ [k]: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : null })} />)}
              </div>
            )}
            <div className="grid cols-2" style={{ ['--gap' as any]: '10px' }}>
              <Field label="Catégorie de notification">{(id) => <select id={id} className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{meta.categories.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>}</Field>
              <Field label="Importance">{(id) => <select id={id} className="select" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{Object.entries(PRIORITY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
            </div>
            <TextField label="Titre de la notification" value={f.title_tpl} onChange={(e) => setF({ ...f, title_tpl: e.target.value })} hint={`Champs utilisables : ${ev.fields.map((x) => `{${x.key}}`).join(' ')}`} />
            <TextField label="Message (facultatif)" value={f.body_tpl} onChange={(e) => setF({ ...f, body_tpl: e.target.value })} />
            <TextField label="Lien (facultatif, interne)" value={f.link_tpl} onChange={(e) => setF({ ...f, link_tpl: e.target.value })} hint="Exemple : /trouve/{itemId}" />
          </>
        )}
      </div>
    </Modal>
  );
}

function RuleTest({ meta, rule, onClose }: { meta: Meta; rule: any; onClose: () => void }) {
  const ev = meta.events.find((e) => e.code === rule.event)!;
  const [vals, setVals] = useState<Record<string, string>>({});
  const t = useMutation({ mutationFn: () => api.post(`/automation/rules/${rule.id}/preview`, { payload: Object.fromEntries(Object.entries(vals).filter(([, v]) => v !== '').map(([k, v]) => [k, /^\d+$/.test(v) && ev.fields.find((x) => x.key === k)?.kind !== 'text' ? Number(v) : v])) }) });
  return (
    <Modal title={`Tester : ${rule.name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button><Button variant="primary" loading={t.isPending} onClick={() => t.mutate()}>Lancer l’essai</Button></>}>
      <div className="stack">
        <p className="small muted">Saisissez un exemple d’événement. Rien n’est envoyé : l’essai indique seulement combien de personnes seraient prévenues et avec quel texte.</p>
        {ev.fields.map((f) => <TextField key={f.key} label={f.label} value={vals[f.key] ?? ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} hint={f.kind === 'user' ? 'N° de compte de la personne' : undefined} />)}
        {t.error && <ErrorBox error={t.error} />}
        {t.data && (
          <div className={`alert ${t.data.triggers ? 'info' : 'error'}`} role="status">
            {t.data.triggers ? <div><strong>La règle se déclencherait.</strong> {t.data.recipients} personne(s) prévenue(s).<br />Titre : « {t.data.title} »{t.data.body ? <><br />Message : « {t.data.body} »</> : null}{t.data.link ? <><br />Lien : {t.data.link}</> : null}</div> : <div>La règle ne se déclencherait pas avec cet exemple (condition non remplie).</div>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function Runs() {
  const q = useQuery<any[]>({ queryKey: ['automation-runs'], queryFn: () => api.get('/automation/runs'), refetchInterval: 15_000 });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data?.length) return <Empty title="Aucune exécution pour le moment">Dès qu’une règle se déclenche, elle apparaît ici avec le nombre de personnes prévenues.</Empty>;
  return (
    <div className="card"><div className="table-wrap" style={{ border: 0 }}><table className="table"><thead><tr><th>Date</th><th>Règle</th><th>Résultat</th><th>Personnes</th><th>Détail</th></tr></thead>
      <tbody>{q.data.map((r) => <tr key={r.id}><td className="small">{fmtDateTime(r.at)}</td><td>{r.rule_name}</td><td><Badge kind={r.status === 'done' ? 'success' : r.status === 'failed' ? 'danger' : 'warning'}>{{ done: 'Faite', skipped: 'Ignorée', failed: 'Échec' }[r.status as 'done'] ?? r.status}</Badge></td><td>{r.recipients}</td><td className="small muted">{r.detail ?? ''}</td></tr>)}</tbody></table></div></div>
  );
}
