import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtDateTime } from '../../lib/api';
import { Badge, Button, Empty, ErrorBox, ListSkeleton, PageHead, Progress, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { enqueue, flushQueue, useOnline } from '../../lib/offline';

export function ProgressPage() {
  const qc = useQueryClient(); const toast = useToast();
  const online = useOnline();
  const p = useQuery({ queryKey: ['progress'], queryFn: () => api.get('/progress') });
  const goals = useQuery({ queryKey: ['goals'], queryFn: () => api.get('/progress/goals') });
  const [title, setTitle] = useState(''); const [date, setDate] = useState('');
  const add = useMutation({
    mutationFn: async () => {
      // Hors connexion, l'objectif est mis en file d'attente et synchronisé au retour du réseau
      if (!online) { enqueue({ type: 'goal.create', payload: { title, target_date: date || null } }); return { queued: true }; }
      return api.post('/progress/goals', { title, target_date: date || null });
    },
    onSuccess: (r: any) => { toast(r?.queued ? 'Objectif enregistré hors connexion — il sera synchronisé' : 'Objectif ajouté', 'success'); setTitle(''); setDate(''); qc.invalidateQueries({ queryKey: ['goals'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const toggle = useMutation({ mutationFn: (g: any) => api.patch(`/progress/goals/${g.id}`, { done: !g.done_at }), onSuccess: () => qc.invalidateQueries({ queryKey: ['goals'] }) });
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/progress/goals/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['goals'] }) });

  if (p.isLoading) return <ListSkeleton />;
  if (p.error) return <ErrorBox error={p.error} />;
  const s = p.data.summary;
  const max = Math.max(1, ...p.data.activity_30d.map((a: any) => a.n));
  const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10); return { d, n: p.data.activity_30d.find((a: any) => a.day === d)?.n ?? 0 }; });
  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      <PageHead eyebrow="UniProgress" title="Ma progression" subtitle="Votre activité et votre organisation. Aucun classement, aucune comparaison avec d’autres étudiants." />
      <div className="grid cols-4">
        <div className="card"><div className="eyebrow">Devoirs rendus</div><div className="stat">{s.submitted}<small>/{s.due}</small></div>{s.submission_rate != null && <Progress value={s.submission_rate} kind={s.submission_rate < 60 ? 'warning' : 'success'} />}</div>
        <div className="card"><div className="eyebrow">Dans les délais</div><div className="stat">{s.on_time}</div></div>
        <div className="card"><div className="eyebrow">Cours consultés</div><div className="stat">{s.resources_consulted}</div></div>
        <div className="card"><div className="eyebrow">Moyenne des devoirs corrigés</div><div className="stat">{s.graded_average ?? '—'}{s.graded_average != null && <small>/20</small>}</div><div className="small faint">Indicatif — hors résultats officiels</div></div>
      </div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section className="card"><div className="card-head"><h4>Activité des 30 derniers jours</h4></div>
          <div className="spark" role="img" aria-label="Activité quotidienne">{days.map((d) => <span key={d.d} title={`${fmtDate(d.d)} : ${d.n} action${d.n > 1 ? 's' : ''}`} style={{ height: `${Math.max(4, (d.n / max) * 100)}%`, opacity: d.n ? 1 : 0.25 }} />)}</div>
          <div className="row spread small faint"><span>{fmtDate(days[0].d, { day: 'numeric', month: 'short' })}</span><span>Aujourd’hui</span></div></section>
        <section className="card"><div className="card-head"><h4>À venir</h4><Link to="/learn/devoirs" className="small">Tous les devoirs</Link></div>
          {p.data.upcoming.length === 0 ? <p className="muted small">Aucun devoir en attente. 👏</p> : p.data.upcoming.map((a: any) => <Link key={a.id} to={`/learn/devoirs/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><div className="grow"><strong>{a.title}</strong><div className="small muted">{a.subject}</div></div><Badge kind="warning">{fmtDateTime(a.due_at)}</Badge></Link>)}</section>
      </div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section className="card"><div className="card-head"><h4>Mes objectifs</h4></div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (title.trim().length > 1) add.mutate(); }}><input className="input" aria-label="Nouvel objectif" placeholder="Ex. Réviser le chapitre 3 d’algo" value={title} onChange={(e) => setTitle(e.target.value)} /><input className="input" style={{ width: 150 }} type="date" aria-label="Date cible" value={date} onChange={(e) => setDate(e.target.value)} /><Button type="submit" variant="primary" disabled={title.trim().length < 2}>Ajouter</Button></form>
          <div className="divider-list" style={{ marginTop: 10 }}>{goals.data?.map((g: any) => <div key={g.id} className="list-row"><input type="checkbox" style={{ width: 18, height: 18, accentColor: 'var(--accent-700)' }} checked={!!g.done_at} onChange={() => toggle.mutate(g)} aria-label={`Terminé : ${g.title}`} /><div className="grow" style={{ textDecoration: g.done_at ? 'line-through' : undefined, opacity: g.done_at ? 0.6 : 1 }}>{g.title}{g.target_date && <div className="small faint">avant le {fmtDate(g.target_date)}</div>}</div><Button variant="ghost" size="sm" icon aria-label="Supprimer" onClick={() => remove.mutate(g.id)}><I.x size={15} /></Button></div>)}</div>
          {goals.data?.length === 0 && <p className="muted small" style={{ marginTop: 10 }}>Fixez-vous un premier objectif de révision.</p>}</section>
        <section className="card"><div className="card-head"><h4>Résultats officiels</h4></div>
          {p.data.official_results.length === 0 ? <p className="muted small">Aucun résultat publié par la scolarité pour l’instant. Seules les notes officielles apparaissent ici.</p> : p.data.official_results.map((r: any, i: number) => <div key={i} className="list-row"><div className="grow"><strong>{r.subject}</strong><div className="small muted">{r.semester ?? ''} · publié le {fmtDate(r.published_at)}</div></div><Badge kind={r.grade >= 10 ? 'success' : 'danger'}>{r.grade}/20</Badge></div>)}</section>
      </div>
    </div>
  );
}
