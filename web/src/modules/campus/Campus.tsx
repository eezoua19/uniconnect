import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, fmtDate, fmtDateTime, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { ReadAloudButton } from '../../components/ReadAloud';

const CATEGORIES: Record<string, string> = { actualite: 'Actualité', annonce: 'Annonce', communique: 'Communiqué', examen: 'Examens', inscription: 'Inscriptions', evenement: 'Événement' };
const CAL_KIND: Record<string, string> = { examen: 'Examens', inscription: 'Inscriptions', vacances: 'Vacances', rentree: 'Rentrée', deliberation: 'Délibérations', autre: 'Autre' };

export function CampusHome() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'news' | 'calendar' | 'directory' | 'scheduled'>('news');
  const [creating, setCreating] = useState(false);
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniCampus" title="Portail officiel" subtitle="Actualités, communiqués, calendrier universitaire et services."
        actions={can('campus.publish') && <Button variant="primary" onClick={() => setCreating(true)}><I.plus /> Publier</Button>} />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'news', label: 'Actualités' }, { id: 'calendar', label: 'Calendrier' }, { id: 'directory', label: 'Départements et services' }, ...(can('campus.publish') ? [{ id: 'scheduled' as const, label: 'Programmées' }] : [])]} />
      {tab === 'news' && <News />}
      {tab === 'scheduled' && <News scheduled />}
      {tab === 'calendar' && <Calendar />}
      {tab === 'directory' && <Directory />}
      {creating && <PublishForm onClose={() => setCreating(false)} />}
    </div>
  );
}

function News({ scheduled }: { scheduled?: boolean }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [official, setOfficial] = useState(false);
  const [archived, setArchived] = useState(false);
  const list = useQuery({ queryKey: ['announcements', q, category, official, archived, scheduled], queryFn: () => api.get(`/campus/announcements${qs({ q, category, official: official ? 1 : '', archived: archived ? 1 : '', scheduled: scheduled ? 1 : '' })}`), placeholderData: (p) => p });
  return (
    <div className="stack">
      <div className="row wrap">
        <input className="input" style={{ maxWidth: 280 }} placeholder="Rechercher…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ width: 170 }} aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Toutes catégories</option>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <label className="check"><input type="checkbox" checked={official} onChange={(e) => setOfficial(e.target.checked)} /> Officiel uniquement</label>
        {!scheduled && <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archives</label>}
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0 ? <Empty title="Aucune publication" icon={<I.megaphone size={36} />}>Aucune publication ne correspond à ces critères.</Empty> : (
        <div className="stack">
          {list.data.map((a: any) => (
            <Link key={a.id} to={`/campus/${a.id}`} className="card interactive" style={{ color: 'inherit', textDecoration: 'none', borderLeft: a.is_official ? '3px solid var(--navy-900)' : undefined }}>
              <div className="row wrap" style={{ marginBottom: 6 }}>
                {a.is_official ? <Badge kind="official">✓ Officiel</Badge> : <Badge>{CATEGORIES[a.category]}</Badge>}
                {!!a.is_official && <Badge>{CATEGORIES[a.category]}</Badge>}
                {a.pinned ? <Badge kind="accent">Épinglé</Badge> : null}
                {(a.target_program || a.target_level) && <Badge kind="warning">Ciblé : {[a.target_program, a.target_level, a.target_group].filter(Boolean).join(' · ')}</Badge>}
                <span className="small faint" style={{ marginLeft: 'auto' }}>{new Date(a.publish_at) > new Date() ? `Programmé le ${fmtDateTime(a.publish_at)}` : relative(a.publish_at)}</span>
              </div>
              <h4>{a.title}</h4>
              {a.summary && <p className="muted" style={{ marginTop: 4 }}>{a.summary}</p>}
              <div className="small faint" style={{ marginTop: 8 }}>{a.author_name}{a.service_name ? ` · ${a.service_name}` : ''}</div>
            </Link>))}
        </div>)}
    </div>
  );
}

export function AnnouncementDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['announcement', id], queryFn: () => api.get(`/campus/announcements/${id}`) });
  const archive = useMutation({ mutationFn: (archived: boolean) => api.patch(`/campus/announcements/${id}`, { archived }), onSuccess: () => { toast('Publication mise à jour', 'success'); qc.invalidateQueries(); } });
  const [form, setForm] = useState<null | 'edit' | 'copy'>(null);
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const a = q.data;
  return (
    <article className="stack" style={{ ['--gap' as any]: '20px', maxWidth: 780 }}>
      <Link to="/campus" className="small"><I.chevL size={12} /> Retour au portail</Link>
      <div className="row wrap">{a.is_official ? <Badge kind="official">✓ Communication officielle</Badge> : <Badge>{CATEGORIES[a.category]}</Badge>}{a.archived ? <Badge kind="warning">Archivé</Badge> : null}</div>
      <h1>{a.title}</h1>
      <div className="muted small">Publié le {fmtDateTime(a.publish_at)} par {a.author_name}{a.service_name ? ` — ${a.service_name}` : ''}</div>
      <div><ReadAloudButton id={`ann-${a.id}`} text={[a.title, a.summary, a.body].filter(Boolean).join('. ')} label="Écouter cette publication" /></div>
      {a.summary && <p style={{ fontSize: '1.1rem' }}>{a.summary}</p>}
      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7, maxWidth: '68ch' }}>{a.body}</div>
      {!a.canEdit && a.requires_ack ? <ConfirmRead id={a.id} readAt={a.read_at} /> : null}
      {a.canEdit && <DeliveryPanel id={a.id} />}
      {a.canEdit && <ReadsPanel id={a.id} />}
      {a.canEdit && <div className="row"><Button onClick={() => setForm('edit')}>Modifier</Button><Button variant="secondary" onClick={() => setForm('copy')}>Dupliquer</Button><Button onClick={() => archive.mutate(!a.archived)}>{a.archived ? 'Désarchiver' : 'Archiver'}</Button><span className="small faint">{a.views} consultation{a.views > 1 ? 's' : ''}</span></div>}
      {form && <PublishForm onClose={() => setForm(null)} initial={a} editId={form === 'edit' ? a.id : undefined} />}
    </article>
  );
}

function DeliveryPanel({ id }: { id: number }) {
  const q = useQuery({ queryKey: ['announcement-delivery', id], queryFn: () => api.get(`/campus/announcements/${id}/delivery`) });
  if (q.isLoading || q.error || !q.data) return null;
  const d = q.data;
  return (
    <section className="card stack" aria-label="Rapport de diffusion">
      <div className="row spread wrap"><strong>Diffusion</strong><Badge kind={d.state === 'sent' ? 'success' : d.state === 'scheduled' ? 'warning' : undefined} dot>{d.state === 'sent' ? 'Envoyée' : d.state === 'scheduled' ? `Programmée le ${fmtDateTime(d.publish_at)}` : 'Archivée'}</Badge></div>
      {d.state === 'scheduled'
        ? <p className="small muted" style={{ margin: 0 }}>Elle partira automatiquement à l’heure prévue vers environ {d.audience} étudiant{d.audience > 1 ? 's' : ''}. Vous pouvez encore la modifier.</p>
        : <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li>{d.notified} étudiant{d.notified > 1 ? 's' : ''} notifié{d.notified > 1 ? 's' : ''} dans l’application (sur {d.audience} concerné{d.audience > 1 ? 's' : ''})</li>
            <li>{d.pushed} notification{d.pushed > 1 ? 's' : ''} envoyée{d.pushed > 1 ? 's' : ''} sur appareil · {d.with_device} étudiant{d.with_device > 1 ? 's' : ''} concerné{d.with_device > 1 ? 's' : ''} {d.with_device > 1 ? 'ont' : 'a'} un appareil abonné</li>
            <li>{d.opened} ouverture{d.opened > 1 ? 's' : ''} de la publication</li>
          </ul>}
      <p className="small faint" style={{ margin: 0 }}>Les étudiants sans appareil abonné, ou en « ne pas déranger », la voient dans l’application sans notification sur l’appareil. Une livraison n’est jamais garantie à 100 % (réseau, réglages du téléphone).</p>
    </section>
  );
}

function ConfirmRead({ id, readAt }: { id: number; readAt: string | null }) {
  const qc = useQueryClient(); const toast = useToast();
  const m = useMutation({ mutationFn: () => api.post(`/campus/announcements/${id}/read`, {}), onSuccess: () => { toast('Lecture confirmée, merci', 'success'); qc.invalidateQueries({ queryKey: ['announcement', String(id)] }); qc.invalidateQueries({ queryKey: ['wall'] }); }, onError: (e) => toast(errMsg(e), 'error') });
  if (readAt) return <div className="alert success" role="status">Vous avez confirmé votre lecture le {fmtDateTime(readAt)}.</div>;
  return <div className="alert warning"><strong>Cette publication demande une confirmation de lecture.</strong> <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>J’ai lu</Button></div>;
}

/** Suivi nominatif des lectures, visible seulement du personnel qui publie. */
function ReadsPanel({ id }: { id: number }) {
  const toast = useToast();
  const q = useQuery({ queryKey: ['announcement-reads', id], queryFn: () => api.get(`/campus/announcements/${id}/reads`) });
  const remind = useMutation({ mutationFn: () => api.post(`/campus/announcements/${id}/remind`, {}), onSuccess: (r: any) => toast(`Rappel envoyé à ${r.reminded} étudiant${r.reminded > 1 ? 's' : ''}`, 'success'), onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton rows={1} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const r = q.data;
  const pct = r.total ? Math.round((r.read / r.total) * 100) : 0;
  return (
    <section className="card stack" aria-label="Suivi des lectures">
      <div className="row spread wrap"><strong>Lectures : {r.read} sur {r.total} étudiant{r.total > 1 ? 's' : ''} ({pct} %)</strong>{r.pending.length > 0 && <Button size="sm" loading={remind.isPending} onClick={() => remind.mutate()}>Relancer ceux qui n’ont pas lu</Button>}</div>
      <progress value={r.read} max={Math.max(r.total, 1)} aria-label="Part des étudiants qui ont lu" style={{ width: '100%' }} />
      {r.pending.length > 0 && <details><summary className="small">Pas encore lu ({r.truncated ? '200 premiers' : r.pending.length})</summary><ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{r.pending.map((p: any) => <li key={p.id}>{p.name}{p.group_name ? ` — ${p.group_name}` : ''}</li>)}</ul></details>}
    </section>
  );
}

function Calendar() {
  const cal = useQuery({ queryKey: ['calendar'], queryFn: () => api.get('/campus/calendar') });
  const { can } = useAuth();
  const [adding, setAdding] = useState(false);
  if (cal.isLoading) return <ListSkeleton />;
  if (cal.error) return <ErrorBox error={cal.error} />;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="stack">
      {can('academic.manage') && <div><Button onClick={() => setAdding(true)}><I.plus /> Ajouter une date</Button></div>}
      {cal.data.length === 0 ? <Empty title="Calendrier vide">Aucune date n’a encore été publiée.</Empty> : (
        <div className="card divider-list" style={{ padding: '0 20px' }}>
          {cal.data.map((c: any) => {
            const past = c.ends_on < today, current = c.starts_on <= today && today <= c.ends_on;
            return (
              <div key={c.id} className="list-row" style={{ opacity: past ? 0.55 : 1 }}>
                <div style={{ width: 120 }} className="mono small">{fmtDate(c.starts_on, { day: 'numeric', month: 'short' })}{c.ends_on !== c.starts_on && <> → {fmtDate(c.ends_on, { day: 'numeric', month: 'short' })}</>}</div>
                <div className="grow"><strong>{c.title}</strong>{c.description && <div className="small muted">{c.description}</div>}</div>
                {current && <Badge kind="success" dot>En cours</Badge>}<Badge kind={c.kind === 'examen' ? 'danger' : 'accent'}>{CAL_KIND[c.kind]}</Badge>
              </div>);
          })}
        </div>)}
      {adding && <CalendarForm onClose={() => setAdding(false)} />}
    </div>
  );
}

function CalendarForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ title: '', kind: 'examen', starts_on: '', ends_on: '', description: '' });
  const m = useMutation({ mutationFn: () => api.post('/campus/calendar', f), onSuccess: () => { toast('Date ajoutée', 'success'); qc.invalidateQueries({ queryKey: ['calendar'] }); onClose(); }, onError: (e) => toast(errMsg(e), 'error') });
  return (
    <Modal title="Ajouter au calendrier" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={!f.title || !f.starts_on || !f.ends_on} onClick={() => m.mutate()}>Ajouter</Button></>}>
      <div className="stack">
        <TextField label="Intitulé" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Field label="Type">{(id) => <select id={id} className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(CAL_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Début" type="date" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /><TextField label="Fin" type="date" value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></div>
      </div>
    </Modal>
  );
}

function Directory() {
  const d = useQuery({ queryKey: ['directory'], queryFn: () => api.get('/campus/directory') });
  if (d.isLoading) return <ListSkeleton />;
  if (d.error) return <ErrorBox error={d.error} />;
  return (
    <div className="grid cols-2">
      <section className="card"><div className="card-head"><h4>Départements et filières</h4></div>
        {d.data.departments.map((dep: any) => (
          <div key={dep.id} style={{ marginBottom: 16 }}><strong>{dep.name}</strong><div className="small faint">{dep.faculty_name}</div>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{d.data.programs.filter((p: any) => p.department_id === dep.id).map((p: any) => <li key={p.id}><strong>{p.name}</strong>{p.description && <span className="muted"> — {p.description}</span>}</li>)}</ul>
          </div>))}
        {!d.data.departments.length && <p className="muted">Aucun département renseigné.</p>}
      </section>
      <section className="card"><div className="card-head"><h4>Services universitaires</h4></div>
        {d.data.services.map((s: any) => (
          <div key={s.id} style={{ marginBottom: 14 }}><strong>{s.name}</strong>{s.description && <div className="small muted">{s.description}</div>}<div className="small faint">{[s.hours, s.building_name].filter(Boolean).join(' · ')}</div></div>))}
        {!d.data.services.length && <p className="muted">Aucun service renseigné.</p>}
        <Link to="/support/nouveau" className="btn btn-secondary btn-sm" style={{ marginTop: 8 }}><I.lifebuoy size={15} /> Faire une demande</Link>
      </section>
    </div>
  );
}

/** Modèles de départ : textes neutres, sans date ni coordonnée inventée ; à relire et adapter avant de publier. */
const TEMPLATES: Record<string, { label: string; title: string; summary: string; body: string; category: string }> = {
  rentree: { label: 'Bonne rentrée', title: 'Bonne rentrée à toutes et à tous !', summary: 'Toute l’équipe vous souhaite une excellente année universitaire.', category: 'annonce',
    body: 'Chers étudiants,\n\nL’Université vous souhaite une très bonne rentrée et une année pleine de réussite. Retrouvez votre emploi du temps, vos cours et les informations du campus dans UniConnect.\n\nBonne reprise à toutes et à tous !' },
  rappel: { label: 'Rappel général', title: 'Rappel important', summary: 'Merci de lire ce message jusqu’au bout.', category: 'annonce',
    body: 'Chers étudiants,\n\nNous vous rappelons les points suivants :\n\n- \n- \n\nMerci de votre attention.' },
};
const localInput = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

function PublishForm({ onClose, initial, editId }: { onClose: () => void; initial?: any; editId?: number }) {
  const { can } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const dir = useQuery({ queryKey: ['directory'], queryFn: () => api.get('/campus/directory') });
  const levels = useQuery({ queryKey: ['public-refs'], queryFn: () => api.get('/auth/public-refs') });
  const scheduled = initial?.publish_at && new Date(initial.publish_at) > new Date();
  const [f, setF] = useState({
    title: initial?.title ?? '', summary: initial?.summary ?? '', body: initial?.body ?? '', category: initial?.category ?? 'annonce', is_official: !!initial?.is_official, pinned: !!initial?.pinned,
    publish_at: editId ? (scheduled ? localInput(initial.publish_at) : '') : '', target_program_id: initial?.target_program_id ? String(initial.target_program_id) : '', target_level_id: initial?.target_level_id ? String(initial.target_level_id) : '',
    target_group_id: initial?.target_group_id ? String(initial.target_group_id) : '', requires_ack: !!initial?.requires_ack,
  });
  const alreadySent = !!editId && !scheduled;
  const groups = (levels.data?.groups ?? []).filter((g: any) => (!f.target_program_id || String(g.program_id) === f.target_program_id) && (!f.target_level_id || String(g.level_id) === f.target_level_id));
  const audience = useQuery({
    queryKey: ['announcement-audience', f.target_program_id, f.target_level_id, f.target_group_id],
    queryFn: () => api.get(`/campus/announcements/audience${qs({ program_id: f.target_program_id, level_id: f.target_level_id, group_id: f.target_group_id })}`),
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, publish_at: f.publish_at ? new Date(f.publish_at).toISOString() : null, target_program_id: f.target_program_id || null, target_level_id: f.target_level_id || null, target_group_id: f.target_group_id || null };
      if (!editId) return api.post('/campus/announcements', body);
      const { publish_at, ...rest } = body;   // une publication déjà partie garde sa date
      return api.patch(`/campus/announcements/${editId}`, alreadySent ? rest : { ...rest, publish_at: publish_at ?? new Date().toISOString() });
    },
    onSuccess: () => {
      toast(editId ? 'Publication modifiée' : f.publish_at ? 'Publication programmée' : 'Publié — les destinataires sont notifiés', 'success');
      for (const k of ['announcements', 'announcement', 'announcement-reads', 'announcement-delivery', 'wall']) qc.invalidateQueries({ queryKey: [k] });
      onClose();
    },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  return (
    <Modal title={editId ? 'Modifier la publication' : initial ? 'Dupliquer la publication' : 'Nouvelle publication'} wide onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>{editId ? 'Enregistrer' : f.publish_at ? 'Programmer' : 'Publier'}</Button></>}>
      <div className="stack">
        {!editId && !initial && (
          <Field label="Partir d’un modèle (à relire avant de publier)">{(id) => (
            <select id={id} className="select" value="" onChange={(e) => { const t = TEMPLATES[e.target.value]; if (t) setF({ ...f, title: t.title, summary: t.summary, body: t.body, category: t.category }); }}>
              <option value="">Aucun</option>{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
            </select>)}</Field>
        )}
        {alreadySent && <p className="small muted" role="note" style={{ margin: 0 }}>Cette publication est déjà partie : les étudiants déjà notifiés ne reçoivent pas de nouvelle notification, mais verront le texte modifié.</p>}
        <TextField label="Titre" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} error={err.title} />
        <TextField label="Résumé" value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} />
        <Field label="Contenu" error={err.body}>{(id) => <textarea id={id} className="textarea" style={{ minHeight: 160 }} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Catégorie">{(id) => <select id={id} className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
          {!alreadySent && <TextField label="Publication programmée (facultatif)" type="datetime-local" value={f.publish_at} onChange={(e) => setF({ ...f, publish_at: e.target.value })} hint={editId ? 'Vide : la publication part tout de suite' : undefined} />}
          <Field label="Cibler une filière">{(id) => <select id={id} className="select" value={f.target_program_id} onChange={(e) => setF({ ...f, target_program_id: e.target.value })}><option value="">Toutes</option>{dir.data?.programs.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
          <Field label="Cibler un niveau">{(id) => <select id={id} className="select" value={f.target_level_id} onChange={(e) => setF({ ...f, target_level_id: e.target.value })}><option value="">Tous</option>{levels.data?.levels.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>
        </div>
        <div className="row wrap">
          <label className="check">Groupe <select className="select" style={{ width: 170 }} aria-label="Cibler un groupe" value={f.target_group_id} onChange={(e) => setF({ ...f, target_group_id: e.target.value })}><option value="">Tous</option>{groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
          <span className="small muted" role="status">{audience.data ? `≈ ${audience.data.count} étudiant${audience.data.count > 1 ? 's' : ''} destinataire${audience.data.count > 1 ? 's' : ''}` : '…'}</span>
          <label className="check"><input type="checkbox" checked={f.requires_ack} onChange={(e) => setF({ ...f, requires_ack: e.target.checked })} /> Demander une confirmation de lecture</label>
          {can('campus.official') && <label className="check"><input type="checkbox" checked={f.is_official} onChange={(e) => setF({ ...f, is_official: e.target.checked })} /> Communication officielle</label>}
          <label className="check"><input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /> Épingler</label>
        </div>
      </div>
    </Modal>
  );
}
