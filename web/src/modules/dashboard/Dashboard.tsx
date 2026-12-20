import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, fmtDate, fmtDateTime, fmtTime, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, CountUp, Empty, ErrorBox, Skeleton, PageHead } from '../../components/ui';
import { I } from '../../components/icons';
import { AnnouncementWall } from './AnnouncementWall';
import { ReadAloudButton } from '../../components/ReadAloud';
import { roleLabel } from '../../app/Shell';
import { ExamList, Hello, NowCard, WeekChart } from './StudentHome';
import { DayRing, StreakCard } from './DayRing';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

/** Carte du tableau de bord. Vide, elle se réduit et propose une suite utile plutôt qu'un simple « rien à afficher ». */
function Block({ title, to, children, empty, emptyText, emptyAction }: {
  title: string; to?: string; children: React.ReactNode; empty?: boolean;
  emptyText?: string; emptyAction?: { label: string; to: string };
}) {
  return (
    <section className={`card${empty ? ' card-empty' : ''}`}>
      <div className="card-head"><h4>{title}</h4>{to && !empty && <Link to={to} className="small">Tout voir <I.chevR size={12} style={{ verticalAlign: -1 }} /></Link>}</div>
      {empty
        ? <div className="empty-inline">
            <p className="muted small">{emptyText ?? 'Rien à afficher pour le moment.'}</p>
            {emptyAction && <Link to={emptyAction.to} className="small empty-inline-action">{emptyAction.label} <I.chevR size={12} style={{ verticalAlign: -1 }} /></Link>}
          </div>
        : children}
    </section>
  );
}

/** Phrase lue à voix haute pour « Lire ma journée » : les cours d'aujourd'hui (heure d'Abidjan), annulés exclus. */
export function dayReading(week: any[], nowIso = new Date().toISOString()): string {
  const today = nowIso.slice(0, 10);
  const hm = (iso: string) => { const [h, m] = new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Abidjan' }).split(':'); return m === '00' ? `${Number(h)} heures` : `${Number(h)} heures ${Number(m)}`; };
  const items = week.filter((s) => s.status !== 'cancelled' && s.starts_at.slice(0, 10) === today).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  if (!items.length) return 'Vous n’avez aucun cours aujourd’hui.';
  return `Aujourd’hui, vous avez ${items.length} cours. ` + items.map((s) => `De ${hm(s.starts_at)} à ${hm(s.ends_at)} : ${s.subject}, salle ${s.room_name ?? s.room}${s.status === 'modified' ? ', horaire modifié' : ''}.`).join(' ');
}

const dayLabel = (iso: string) => fmtDate(iso, { weekday: 'long', day: 'numeric', month: 'long' });

export function Dashboard() {
  const { me } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard') });
  if (q.isLoading) return <div className="stack" style={{ ['--gap' as any]: '28px' }} aria-busy="true" aria-label="Chargement du tableau de bord"><Skeleton h={64} w="46%" /><div className="grid cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={96} />)}</div><div className="grid cols-2"><Skeleton h={230} /><Skeleton h={230} /></div></div>;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  const isStudent = me!.roles.includes('student');
  const isTeacher = me!.roles.includes('teacher');

  return (
    <div className="stack" style={{ ['--gap' as any]: '28px' }}>
      {isStudent
        ? <Hello firstName={me!.user.first_name} program={me!.user.program_code ? `${me!.user.level_code ?? ''} ${me!.user.program_code}`.trim() : null} />
        : <PageHead eyebrow={roleLabel(me?.primaryRole)} title={`${greeting()}, ${me!.user.first_name}`}
            subtitle={`${fmtDate(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${me!.user.program_code ? ` · ${me!.user.program_code} ${me!.user.level_code ?? ''}` : ''}`} />}

      {isStudent && (
        <>
          <div><ReadAloudButton id="day" text={dayReading(d.week ?? [])} label="Lire ma journée" /></div>
          <NowCard week={d.week ?? []} next={d.nextClasses ?? []} />
          <div className="grid cols-2 stagger"><DayRing week={d.week ?? []} /><StreakCard /></div>
          <div className="home-split">
            <WeekChart week={d.week ?? []} />
            <ExamList exams={d.upcomingExams ?? []} />
          </div>
          <div className="grid cols-2 stagger">
            <Block title="Devoirs à rendre" to="/learn/devoirs" empty={!d.dueAssignments.length} emptyText="Aucun devoir à rendre pour l’instant. Profites-en pour avancer tes révisions." emptyAction={{ label: 'Voir mes cours', to: '/learn' }}>
              <div className="divider-list">{d.dueAssignments.map((a: any) => (
                <Link key={a.id} to={`/learn/devoirs/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <div className="grow"><strong>{a.title}</strong><div className="small muted">{a.subject} · avant le {fmtDateTime(a.due_at)}</div></div>
                  {a.status ? <Badge kind="success" dot>Déposé</Badge> : <Badge kind="warning" dot>À faire</Badge>}
                </Link>))}</div>
            </Block>
            <AnnouncementWall />
            <Block title="Documents récents" to="/learn" empty={!d.recentResources.length} emptyText="Aucun nouveau document publié par tes enseignants." emptyAction={{ label: 'Parcourir les cours', to: '/learn' }}>
              <div className="divider-list">{d.recentResources.map((r: any) => (
                <Link key={r.id} to={`/learn/cours/${r.course_id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <I.file className="faint" /><div className="grow"><strong>{r.title}</strong><div className="small muted">{r.course}</div></div><Badge>{r.kind}</Badge>
                </Link>))}</div>
            </Block>
            <Block title="Événements" to="/evenements" empty={!d.events.length} emptyText="Aucun événement prévu pour le moment." emptyAction={{ label: 'Voir les événements passés', to: '/evenements' }}>
              {d.events.map((e: any) => <Link key={e.id} to={`/evenements/${e.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><I.ticket className="faint" /><div className="grow"><strong>{e.title}</strong><div className="small muted">{fmtDateTime(e.starts_at)} · {e.location}</div></div></Link>)}
            </Block>
            {d.community && (
              <Block title="Entraide entre étudiants" to="/communaute/entraide" empty={!d.community.help.length} emptyText="Personne n’a encore demandé ou proposé d’aide." emptyAction={{ label: 'Publier une annonce', to: '/communaute/entraide' }}>
                <div className="divider-list">{d.community.help.map((h: any) => (
                  <Link key={h.id} to="/communaute/entraide" className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}>
                    {h.kind === 'need' ? <Badge kind="warning">Cherche</Badge> : <Badge kind="success">Propose</Badge>}
                    <div className="grow"><strong>{h.topic}</strong><div className="small muted">{h.first_name} {h.last_name} · {relative(h.created_at)}</div></div>
                  </Link>))}</div>
              </Block>
            )}
            {d.community && (
              <Block title="Mes clubs" to="/communaute/clubs" empty={!d.community.myClubs.length} emptyText="Tu n’es membre d’aucun club pour l’instant." emptyAction={{ label: 'Découvrir les clubs', to: '/communaute/clubs' }}>
                <div className="divider-list">{d.community.myClubs.map((c: any) => (
                  <Link key={c.id} to={`/communaute/clubs/${c.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><I.users className="faint" /><div className="grow"><strong>{c.name}</strong></div><I.chevR size={14} className="faint" /></Link>))}</div>
              </Block>
            )}
            <Block title="Opportunités" to="/opportunites" empty={!d.opportunities.length} emptyText="Aucune offre de stage ou de bourse ouverte." emptyAction={{ label: 'Régler mes alertes', to: '/opportunites' }}>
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
            <Block title="À corriger" to="/learn/devoirs" empty={!d.toGrade.length} emptyText="Aucune copie en attente : tout est corrigé." emptyAction={{ label: 'Voir les devoirs', to: '/learn/devoirs' }}>
              <div className="divider-list">{d.toGrade.map((a: any) => (
                <Link key={a.id} to={`/learn/devoirs/${a.id}`} className="list-row" style={{ color: 'inherit', textDecoration: 'none' }}><div className="grow"><strong>{a.title}</strong><div className="small muted">{a.course}</div></div><Badge kind="warning">{a.pending} à corriger</Badge></Link>))}</div>
            </Block>
            <Block title="Mes prochains cours" to="/planning" empty={!d.nextClasses.length} emptyText="Aucun cours programmé dans les prochains jours." emptyAction={{ label: 'Ouvrir l’emploi du temps', to: '/planning' }}>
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
