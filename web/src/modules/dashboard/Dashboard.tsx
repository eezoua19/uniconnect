import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, fmtDate, fmtDateTime, fmtTime, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, CountUp, Empty, ErrorBox, Skeleton, PageHead } from '../../components/ui';
import { I } from '../../components/icons';
import { roleLabel } from '../../app/Shell';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

function Block({ title, to, children, empty }: { title: string; to?: string; children: React.ReactNode; empty?: boolean }) {
  return (
    <section className="card">
      <div className="card-head"><h4>{title}</h4>{to && <Link to={to} className="small">Tout voir <I.chevR size={12} style={{ verticalAlign: -1 }} /></Link>}</div>
      {empty ? <p className="muted small">Rien à afficher pour le moment.</p> : children}
    </section>
  );
}

const dayLabel = (iso: string) => fmtDate(iso, { weekday: 'long', day: 'numeric', month: 'long' });

export function Dashboard() {
  const { me, can } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard') });
  if (q.isLoading) return <div className="stack" style={{ ['--gap' as any]: '28px' }} aria-busy="true" aria-label="Chargement du tableau de bord"><Skeleton h={64} w="46%" /><div className="grid cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={96} />)}</div><div className="grid cols-2"><Skeleton h={230} /><Skeleton h={230} /></div></div>;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  const isStudent = me!.roles.includes('student');
  const isTeacher = me!.roles.includes('teacher');

  return (
    <div className="stack" style={{ ['--gap' as any]: '28px' }}>
      <PageHead eyebrow={roleLabel(me?.primaryRole)} title={`${greeting()}, ${me!.user.first_name}`}
        subtitle={`${fmtDate(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${me!.user.program_code ? ` · ${me!.user.program_code} ${me!.user.level_code ?? ''}` : ''}`} />

      {isStudent && (
        <>
          <Focus d={d} />
          <div className="grid cols-4 stagger">
            <Stat label="Notifications" value={d.notifications} onClick={() => window.dispatchEvent(new Event('uc:open-notifications'))} />
            <Stat label="Messages non lus" value={d.unreadMessages} to="/chat" />
            <Stat label="Devoirs à rendre" value={d.dueAssignments.filter((a: any) => !a.status).length} to="/learn/devoirs" warn />
            <Stat label="Prochains événements" value={d.events.length} to="/evenements" />
          </div>
          <div className="grid cols-2 stagger">
            <Block title="Prochains cours" to="/planning" empty={!d.nextClasses.length}>
              <div className="divider-list">{d.nextClasses.map((c: any, i: number) => (
                <div className="list-row" key={i}>
                  <div style={{ width: 62, textAlign: 'center' }}><div className="mono" style={{ fontWeight: 600 }}>{fmtTime(c.starts_at)}</div><div className="faint small">{fmtTime(c.ends_at)}</div></div>
                  <div className="grow"><strong>{c.subject}</strong><div className="small muted">{dayLabel(c.starts_at)} · {c.room}</div></div>
                  <Badge kind={c.kind === 'EXAMEN' ? 'danger' : 'accent'}>{c.kind}</Badge>
                </div>))}</div>
            </Block>
            <Block title="Devoirs à rendre" to="/learn/devoirs" empty={!d.dueAssignments.length}>
              <div className="divider-list">{d.dueAssignments.map((a: any) => (
                <Link key={a.id} to={`/learn/devoirs/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <div className="grow"><strong>{a.title}</strong><div className="small muted">{a.subject} · avant le {fmtDateTime(a.due_at)}</div></div>
                  {a.status ? <Badge kind="success" dot>Déposé</Badge> : <Badge kind="warning" dot>À faire</Badge>}
                </Link>))}</div>
            </Block>
            <Block title="Annonces" to="/campus" empty={!d.announcements.length}>
              <div className="divider-list">{d.announcements.map((a: any) => (
                <Link key={a.id} to={`/campus/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <div className="grow"><strong>{a.title}</strong><div className="small faint">{relative(a.publish_at)}</div></div>
                  {a.is_official ? <Badge kind="official">Officiel</Badge> : null}
                </Link>))}</div>
            </Block>
            <Block title="Documents récents" to="/learn" empty={!d.recentResources.length}>
              <div className="divider-list">{d.recentResources.map((r: any) => (
                <Link key={r.id} to={`/learn/cours/${r.course_id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <I.file className="faint" /><div className="grow"><strong>{r.title}</strong><div className="small muted">{r.course}</div></div><Badge>{r.kind}</Badge>
                </Link>))}</div>
            </Block>
            <Block title="Événements" to="/evenements" empty={!d.events.length}>
              {d.events.map((e: any) => <Link key={e.id} to={`/evenements/${e.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><I.ticket className="faint" /><div className="grow"><strong>{e.title}</strong><div className="small muted">{fmtDateTime(e.starts_at)} · {e.location}</div></div></Link>)}
            </Block>
            <Block title="Opportunités" to="/opportunites" empty={!d.opportunities.length}>
              {d.opportunities.map((o: any) => <Link key={o.id} to={`/opportunites/${o.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><I.briefcase className="faint" /><div className="grow"><strong>{o.title}</strong><div className="small muted">{o.organization}{o.deadline ? ` · avant le ${fmtDate(o.deadline)}` : ''}</div></div></Link>)}
            </Block>
          </div>
        </>
      )}

      {isTeacher && !isStudent && (
        <>
          <div className="grid cols-4">
            <Stat label="Cours publiés" value={d.courses} to="/learn" />
            <Stat label="Dépôts (7 jours)" value={d.submissions7d} to="/learn/devoirs" />
            <Stat label="Séances ouvertes" value={d.openSessions.length} to="/presence/enseignant" />
            <Stat label="Notifications" value={d.notifications} onClick={() => window.dispatchEvent(new Event('uc:open-notifications'))} />
          </div>
          <div className="grid cols-2">
            <Block title="À corriger" to="/learn/devoirs" empty={!d.toGrade.length}>
              <div className="divider-list">{d.toGrade.map((a: any) => (
                <Link key={a.id} to={`/learn/devoirs/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><div className="grow"><strong>{a.title}</strong><div className="small muted">{a.course}</div></div><Badge kind="warning">{a.pending} à corriger</Badge></Link>))}</div>
            </Block>
            <Block title="Mes prochains cours" to="/planning" empty={!d.nextClasses.length}>
              <div className="divider-list">{d.nextClasses.map((c: any, i: number) => (
                <div className="list-row" key={i}><div style={{ width: 62 }} className="mono">{fmtTime(c.starts_at)}</div><div className="grow"><strong>{c.subject}</strong><div className="small muted">{dayLabel(c.starts_at)} · {c.room} · {c.grp}</div></div><Badge kind="accent">{c.kind}</Badge></div>))}</div>
            </Block>
          </div>
        </>
      )}

      {!isStudent && !isTeacher && (
        <>
          <div className="grid cols-4">
            <Stat label="Notifications" value={d.notifications} onClick={() => window.dispatchEvent(new Event('uc:open-notifications'))} />
            {d.tickets && <Stat label="Demandes ouvertes" value={d.tickets.open} to="/admin/gestion" />}
            {d.tickets && <Stat label="En retard" value={d.tickets.overdue} to="/admin/gestion" warn />}
            {d.moderation != null && <Stat label="Signalements" value={d.moderation} to="/admin" warn />}
            {d.pendingOpportunities != null && <Stat label="Opportunités à valider" value={d.pendingOpportunities} to="/opportunites" />}
            {d.users != null && <Stat label="Comptes" value={d.users} to="/admin" />}
          </div>
          {d.security && (
            <Block title="Sécurité (24 h)">
              <div className="row wrap" style={{ ['--gap' as any]: '28px' }}>
                <div><div className="eyebrow">Connexions échouées</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{d.security.failed24h}</div></div>
                <div><div className="eyebrow">Comptes verrouillés</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{d.security.locked}</div></div>
                <Link to="/super" className="small" style={{ marginLeft: 'auto', alignSelf: 'center' }}>Journal d’audit →</Link>
              </div>
            </Block>
          )}
          {d.overview && (
            <div className="grid cols-2">
              <Block title="Utilisateurs par rôle">
                <div className="stack" style={{ ['--gap' as any]: '10px' }}>{d.overview.byRole.map((r: any) => (
                  <div key={r.code} className="row"><span className="grow">{r.name}</span><strong>{r.n}</strong></div>))}</div>
              </Block>
              <Block title="Activité des modules (réelle)">
                <div className="grid cols-2" style={{ ['--gap' as any]: '14px' }}>
                  <Mini label="Cours publiés" v={d.overview.courses} /><Mini label="Messages (7 j)" v={d.overview.messages7d} />
                  <Mini label="Groupes" v={d.overview.groups} /><Mini label="Événements" v={d.overview.events} />
                </div>
                <hr />
                <div className="small muted">{d.overview.lastBackup ? `Dernière sauvegarde : ${fmtDateTime(d.overview.lastBackup.created_at)} (${d.overview.lastBackup.status})` : 'Aucune sauvegarde enregistrée — exécutez « npm run backup -w server ».'}</div>
              </Block>
            </div>
          )}
          {!d.overview && !d.tickets && !d.security && <Empty title="Votre espace est prêt">Les outils de votre périmètre sont accessibles depuis le menu Administration.</Empty>}
        </>
      )}
    </div>
  );
}

/** « Dans 25 min », « dans 3 h », « demain à 08:00 », « ven. 27 nov. à 08:00 » : tout vient de l'heure réelle de l'événement. */
function until(iso: string) {
  const min = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (min < 0) return 'maintenant';
  if (min < 60) return `dans ${Math.max(min, 1)} min`;
  if (min < 360) return `dans ${Math.round(min / 60)} h`;
  const day = (t: number) => fmtDate(new Date(t).toISOString(), { year: 'numeric', month: 'numeric', day: 'numeric' });   // formateur mis en cache (api.ts)
  if (day(Date.parse(iso)) === day(Date.now())) return `aujourd’hui à ${fmtTime(iso)}`;
  if (day(Date.parse(iso)) === day(Date.now() + 86_400_000)) return `demain à ${fmtTime(iso)}`;
  return `${fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short' })} à ${fmtTime(iso)}`;
}

/** L'essentiel du moment, calculé uniquement sur les données réelles : prochain cours, devoir le plus proche non rendu, messages non lus. */
function Focus({ d }: { d: any }) {
  const cls = d.nextClasses?.[0];
  const todo = [...(d.dueAssignments ?? [])].filter((a: any) => !a.status).sort((a: any, b: any) => Date.parse(a.due_at) - Date.parse(b.due_at))[0];
  const urgent = todo && Date.parse(todo.due_at) - Date.now() < 24 * 3600_000;
  const items = [
    cls && { key: 'c', to: '/planning', tone: cls.kind === 'EXAMEN' ? 'danger' : 'accent', icon: <I.calendar size={18} />, label: cls.kind === 'EXAMEN' ? 'Examen' : 'Prochain cours', text: cls.subject, when: `${until(cls.starts_at)}${cls.room ? ` · ${cls.room}` : ''}` },
    todo && { key: 't', to: `/learn/devoirs/${todo.id}`, tone: urgent ? 'danger' : 'warning', icon: <I.clock size={18} />, label: 'À rendre', text: todo.title, when: until(todo.due_at) },
    d.unreadMessages > 0 && { key: 'm', to: '/chat', tone: 'accent', icon: <I.chat size={18} />, label: 'Messagerie', text: `${d.unreadMessages} message${d.unreadMessages > 1 ? 's' : ''} non lu${d.unreadMessages > 1 ? 's' : ''}`, when: 'à lire' },
  ].filter(Boolean) as { key: string; to: string; tone: string; icon: React.ReactNode; label: string; text: string; when: string }[];
  return (
    <section aria-label="À faire maintenant" className="focus">
      <h2 className="focus-title">À faire maintenant</h2>
      {items.length === 0
        ? <div className="focus-empty"><I.check size={18} /> Rien d’urgent : ni cours imminent, ni devoir à rendre, ni message en attente.</div>
        : <div className="focus-grid stagger">{items.map((it) => (
            <Link key={it.key} to={it.to} className={`focus-item tone-${it.tone}`}>
              <span className="focus-ico">{it.icon}</span>
              <span className="focus-body"><span className="eyebrow">{it.label}</span><strong>{it.text}</strong><span className="small muted">{it.when}</span></span>
              <I.chevR size={16} className="focus-go" />
            </Link>))}</div>}
    </section>
  );
}

/** Tuile de chiffre : toujours cliquable et toujours utile (un lien vers la page elle-même n'aurait aucun effet). */
function Stat({ label, value, to, onClick, warn }: { label: string; value: number; to?: string; onClick?: () => void; warn?: boolean }) {
  const inner = (
    <>
      <span className="eyebrow">{label}</span>
      <span className={`stat-value ${warn && value > 0 ? 'is-warn' : ''}`}><CountUp value={value} /></span>
    </>
  );
  if (onClick) return <button type="button" className="card stat-tile" onClick={onClick}>{inner}</button>;
  return <Link to={to!} className="card stat-tile">{inner}</Link>;
}
function Mini({ label, v }: { label: string; v: number }) {
  return <div><div className="eyebrow">{label}</div><div style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', fontWeight: 700 }}>{v}</div></div>;
}
