import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDateTime } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, ListSkeleton, Modal, PageHead, Progress, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { TeamBoard, type Team } from './TeamBoard';

type Status = 'upcoming' | 'open' | 'ended';
interface Program { id: number; code: string; name: string }
export interface TournamentSummary {
  id: number; title: string; subject: string | null; status: Status; starts_at: string; ends_at: string;
  questions: number; seconds: number; rounds: number; counted: number; programs: Program[]; players: number; leaders: string[]; mine: { started: number; points: number };
}
interface Detail extends TournamentSummary {
  blocked: string | null; resume: number | null; can_manage: boolean; by_program: Team[]; by_promo: Team[];
  by_player: { user_id: number; rank: number; name: string; promo: string; points: number; me: boolean }[];
}
interface RunView {
  round: number; rounds: number; index: number; total: number; seconds: number; score: number; phase: 'question' | 'reveal' | 'done';
  question?: { q: string; choices: string[] }; remaining_ms?: number; reveal?: { answer: number; choice: number | null; gained: number; explanation: string | null };
}

const s = (n: number) => (n > 1 ? 's' : '');
const STATUS: Record<Status, { label: string; kind?: 'success' | 'accent' }> = { open: { label: 'En cours', kind: 'success' }, upcoming: { label: 'À venir', kind: 'accent' }, ended: { label: 'Terminé' } };
const when = (t: TournamentSummary) => (t.status === 'upcoming' ? `Commence le ${fmtDateTime(t.starts_at)}` : t.status === 'open' ? `Jusqu’au ${fmtDateTime(t.ends_at)}` : `Terminé le ${fmtDateTime(t.ends_at)}`);
const lead = (t: TournamentSummary) => (!t.leaders.length ? null : t.status === 'ended'
  ? (t.leaders.length > 1 ? `Ex æquo : ${t.leaders.join(', ')}` : `Vainqueur : ${t.leaders[0]}`)
  : `En tête : ${t.leaders.join(', ')}`);

export function TournamentCard({ t }: { t: TournamentSummary }) {
  return (
    <Link to={`/jeux/tournois/${t.id}`} className="card game-tile"><span className="game-ico"><I.flame size={22} /></span>
      <div className="grow"><div className="row spread wrap"><strong>{t.title}</strong><Badge kind={STATUS[t.status].kind}>{STATUS[t.status].label}</Badge></div>
        <p className="small muted">{t.programs.length ? t.programs.map((p) => p.code).join(' · ') : 'Toutes les filières'} · {t.subject ?? 'Toutes les matières'}</p>
        <span className="small faint">{when(t)} · {t.players} joueur{s(t.players)}{lead(t) ? ` · ${lead(t)}` : ''}</span></div></Link>
  );
}

export function TournamentsPage() {
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['tournaments'], queryFn: () => api.get<TournamentSummary[]>('/tournaments') });
  const create = can('games.author') && <Button variant="primary" onClick={() => setCreating(true)}><I.plus size={16} /> Créer un tournoi</Button>;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniJeux" title="Tournois entre filières" subtitle="Jouez vos manches quand vous voulez : chaque point compte pour votre filière et votre promo." actions={<><Link className="btn btn-ghost" to="/jeux">Tous les jeux</Link>{create}</>} />
      {list.isLoading ? <ListSkeleton rows={3} /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : list.data!.length === 0
        ? <Empty title="Aucun tournoi pour l’instant" icon={<I.flame size={36} />}>{can('games.author') ? 'Créez le premier tournoi : les étudiants invités seront prévenus à l’ouverture.' : 'Vous serez prévenu dès qu’un tournoi ouvrira pour votre filière.'}</Empty>
        : <div className="grid cols-2">{list.data!.map((t) => <TournamentCard key={t.id} t={t} />)}</div>}
      {creating && <CreateTournament onClose={() => setCreating(false)} />}
    </div>
  );
}

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function CreateTournament({ onClose }: { onClose: () => void }) {
  const toast = useToast(); const qc = useQueryClient(); const go = useNavigate();
  const programs = useQuery({ queryKey: ['tournaments', 'programs'], queryFn: () => api.get<Program[]>('/tournaments/programs') });
  const subjects = useQuery({ queryKey: ['games', 'subjects', 'live'], queryFn: () => api.get<{ subject: string; n: number }[]>('/games/subjects?kinds=qcm,vf') });
  const [f, setF] = useState(() => ({ title: '', subject: '', questions: 10, seconds: 20, rounds: 3, counted: 5, starts_at: localInput(new Date()), ends_at: localInput(new Date(Date.now() + 7 * 86_400_000)) }));
  const [picked, setPicked] = useState<number[]>([]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: typeof f[k] === 'number' ? Number(e.target.value) : e.target.value });
  const save = useMutation({
    mutationFn: () => api.post<TournamentSummary>('/tournaments', { ...f, subject: f.subject || null, starts_at: new Date(f.starts_at).toISOString(), ends_at: new Date(f.ends_at).toISOString(), program_ids: picked }),
    onSuccess: (t) => { toast('Tournoi créé', 'success'); void qc.invalidateQueries({ queryKey: ['tournaments'] }); go(`/jeux/tournois/${t.id}`); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const select = (key: 'questions' | 'seconds' | 'rounds' | 'counted', label: string, options: number[]) => (
    <div className="field"><label htmlFor={`to-${key}`}>{label}</label><select id={`to-${key}`} className="input" value={f[key]} onChange={set(key)}>{options.map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
  );
  return (
    <Modal title="Créer un tournoi" wide onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit" form="tournament-form" loading={save.isPending}>Créer le tournoi</Button></>}>
      <form id="tournament-form" className="stack" style={{ ['--gap' as any]: '14px' }} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <TextField label="Nom du tournoi" required minLength={3} maxLength={80} placeholder="Ex. Coupe des filières" value={f.title} onChange={set('title')} />
        <div className="grid cols-2">
          <TextField label="Début" type="datetime-local" required value={f.starts_at} onChange={set('starts_at')} />
          <TextField label="Fin" type="datetime-local" required min={f.starts_at} value={f.ends_at} onChange={set('ends_at')} />
        </div>
        <div className="field"><label htmlFor="to-subject">Matière</label><select id="to-subject" className="input" value={f.subject} onChange={set('subject')}><option value="">Toutes les matières</option>{subjects.data?.map((x) => <option key={x.subject} value={x.subject}>{x.subject} ({x.n} questions)</option>)}</select></div>
        <div className="grid cols-2">
          {select('rounds', 'Manches par joueur', [1, 2, 3, 4, 5])}
          {select('questions', 'Questions par manche', [5, 10, 15, 20])}
          {select('seconds', 'Secondes par question', [10, 15, 20, 30, 45])}
          {select('counted', 'Meilleurs scores comptés par équipe', [3, 5, 10, 20])}
        </div>
        <p className="small muted">Le score d’une équipe est la somme de ses {f.counted} meilleurs joueurs : une petite promo a autant de chances qu’une grande.</p>
        <fieldset className="tournament-programs"><legend>Filières invitées</legend>
          <p className="small muted">{picked.length ? `${picked.length} filière${s(picked.length)} choisie${s(picked.length)}` : 'Aucune case cochée : toutes les filières participent.'}</p>
          {programs.isLoading ? <ListSkeleton rows={2} /> : programs.data?.map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /> {p.name} ({p.code})</label>
          ))}
        </fieldset>
      </form>
    </Modal>
  );
}

export function TournamentPage() {
  const { id } = useParams();
  const toast = useToast(); const qc = useQueryClient(); const go = useNavigate();
  const [run, setRun] = useState<RunView | null>(null);
  const [tab, setTab] = useState<'program' | 'promo' | 'player'>('program');
  const q = useQuery({ queryKey: ['tournaments', id], queryFn: () => api.get<Detail>(`/tournaments/${id}`), refetchInterval: run ? false : 30_000 });
  const play = useMutation({ mutationFn: () => api.post<RunView>(`/tournaments/${id}/play`, {}), onSuccess: setRun, onError: (e) => { toast(errMsg(e), 'error'); void q.refetch(); } });
  const cancel = useMutation({
    mutationFn: () => api.del(`/tournaments/${id}`),
    onSuccess: () => { toast('Tournoi annulé', 'success'); void qc.invalidateQueries({ queryKey: ['tournaments'] }); go('/jeux/tournois'); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const quit = () => { setRun(null); void qc.invalidateQueries({ queryKey: ['tournaments'] }); void qc.invalidateQueries({ queryKey: ['games'] }); };

  if (q.isLoading) return <ListSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const t = q.data;
  if (run) return <PlayRound key={`${run.round}`} title={t.title} tid={t.id} first={run} onQuit={quit} />;

  const left = t.rounds - t.mine.started;
  const lastPromo = t.by_promo.find((x) => x.mine), lastProgram = t.by_program.find((x) => x.mine);
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Tournoi entre filières" title={t.title} subtitle={`${t.programs.length ? t.programs.map((p) => p.code).join(' · ') : 'Toutes les filières'} · ${t.subject ?? 'Toutes les matières'}`} actions={<Link className="btn btn-ghost" to="/jeux/tournois">Tous les tournois</Link>} />
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section className="card stack" style={{ ['--gap' as any]: '14px' }} aria-labelledby="tour-play">
          <div className="row spread wrap"><h2 id="tour-play" className="game-q">{t.status === 'ended' ? 'Résultat' : 'Mes manches'}</h2><Badge kind={STATUS[t.status].kind}>{STATUS[t.status].label}</Badge></div>
          <p className="small muted">{when(t)}</p>
          {t.status === 'ended' && <p className="tournament-winner">{lead(t) ?? 'Personne n’a marqué de points.'}</p>}
          {t.blocked ? <p className="muted">{t.blocked}</p> : <>
            <dl className="tournament-mine">
              <div><dt>Mes points</dt><dd>{t.mine.points}</dd></div>
              <div><dt>Ma filière</dt><dd>{lastProgram ? `${lastProgram.rank}ᵉ`.replace(/^1ᵉ$/, '1ʳᵉ') : '–'}</dd></div>
              <div><dt>Ma promo</dt><dd>{lastPromo ? `${lastPromo.rank}ᵉ`.replace(/^1ᵉ$/, '1ʳᵉ') : '–'}</dd></div>
            </dl>
            {t.status === 'open' && (t.resume || left > 0
              ? <Button variant="primary" loading={play.isPending} onClick={() => play.mutate()}>{t.resume ? `Reprendre la manche ${t.resume}` : `Jouer la manche ${t.mine.started + 1} sur ${t.rounds}`}</Button>
              : <p role="status">Vous avez joué vos {t.rounds > 1 ? `${t.rounds} manches` : 'questions'}. Encouragez votre promo !</p>)}
          </>}
          <div className="small muted"><strong>Règles.</strong> {t.rounds} manche{s(t.rounds)} de {t.questions} questions, {t.seconds} secondes par question. Une bonne réponse rapporte de 500 à 1 000 points selon la vitesse. Le score d’une équipe est la somme de ses {t.counted} meilleurs joueurs.</div>
          {t.can_manage && t.status !== 'ended' && <div><Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => { if (window.confirm('Annuler ce tournoi ? Les étudiants ne le verront plus.')) cancel.mutate(); }}>Annuler le tournoi</Button></div>}
        </section>
        <section className="card stack" style={{ ['--gap' as any]: '14px' }} aria-labelledby="tour-board">
          <div className="row spread"><h2 id="tour-board" className="game-q">Classement</h2><span className="small faint">{t.players} joueur{s(t.players)}</span></div>
          <Tabs value={tab} onChange={setTab} items={[{ id: 'program', label: 'Filières' }, { id: 'promo', label: 'Promos' }, { id: 'player', label: 'Joueurs' }]} />
          {t.by_player.length === 0 ? <p className="muted small">Personne n’a encore joué. Ouvrez le score !</p>
            : tab === 'player'
              ? <ol className="live-board">{t.by_player.map((p) => <li key={p.user_id} className={p.me ? 'is-me' : ''}><span className="live-rank">{p.rank}</span><span className="grow">{p.name} <span className="small faint">{p.promo}</span></span><strong>{p.points}</strong></li>)}</ol>
              : <TeamBoard teams={tab === 'program' ? t.by_program : t.by_promo} />}
        </section>
      </div>
    </div>
  );
}

/** Une manche : le serveur donne la question et mesure le temps ; l'appareil n'affiche qu'un compte à rebours. */
function PlayRound({ title, tid, first, onQuit }: { title: string; tid: number; first: RunView; onQuit: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(first);
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [leftMs, setLeftMs] = useState(first.remaining_ms ?? 0);
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const send = async (action: 'answer' | 'next', payload: object) => {
    if (sending.current) return;
    sending.current = true; setBusy(true);
    try {
      const r = await api.post<RunView>(`/tournaments/${tid}/${action}`, { round: v.round, index: v.index, ...payload });
      if (action === 'next') setPicked(null);
      setLeftMs(r.remaining_ms ?? 0); setV(r);
    } catch (e) {
      toast(errMsg(e), 'error');
      // La question a pu avancer (autre onglet, réponse arrivée malgré une coupure) : on se recale sur l'état du serveur
      try { const r = await api.post<RunView>(`/tournaments/${tid}/play`, {}); setPicked(null); setLeftMs(r.remaining_ms ?? 0); setV(r); } catch { onQuit(); }
    } finally { sending.current = false; setBusy(false); }
  };
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });

  useEffect(() => {
    if (v.phase !== 'question') return;
    const end = performance.now() + (v.remaining_ms ?? 0);
    const t = window.setInterval(() => {
      const ms = Math.max(0, end - performance.now());
      setLeftMs(ms);
      if (ms === 0) { window.clearInterval(t); void sendRef.current('answer', { choice: null }); }
    }, 200);
    return () => window.clearInterval(t);
  }, [v]);
  useEffect(() => { heading.current?.focus(); }, [v.index, v.phase === 'done']);   // eslint-disable-line react-hooks/exhaustive-deps

  const left = Math.ceil(leftMs / 1000);
  const chosen = v.reveal ? v.reveal.choice : picked;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow={`Manche ${v.round} sur ${v.rounds}`} title={title} />
      <section className="card game-card" aria-label={`Manche ${v.round}`}>
        {v.phase === 'done' ? <>
          <h2 className="game-q" tabIndex={-1} ref={heading}>Manche terminée</h2>
          <p><span className="stat">{v.score}</span> points pour votre filière et votre promo.</p>
          <div><Button variant="primary" onClick={onQuit}>Voir le classement</Button></div>
        </> : <>
          <div className="row spread small"><span>Question {v.index} sur {v.total} · {v.score} points</span>{v.phase === 'question' && <span className={`badge ${left <= 5 ? 'danger' : 'accent'}`} role="timer" aria-label={`Temps restant ${left} secondes`}>{left} s</span>}</div>
          {v.phase === 'question' && <Progress value={(leftMs / (v.seconds * 1000)) * 100} kind={left <= 5 ? 'warning' : undefined} label={`Temps restant : ${left} secondes`} />}
          <h2 className="game-q" tabIndex={-1} ref={heading}>{v.question!.q}</h2>
          <div className="game-choices" role="group" aria-label="Réponses">
            {v.question!.choices.map((c, k) => {
              const cls = v.reveal ? (k === v.reveal.answer ? 'is-right' : k === chosen ? 'is-wrong' : '') : k === chosen ? 'is-picked' : '';
              return <button key={k} type="button" className={`game-choice ${cls}`} disabled={v.phase !== 'question' || busy} onClick={() => { setPicked(k); void send('answer', { choice: k }); }}>{c}</button>;
            })}
          </div>
          <div role="status" aria-live="polite" className="game-feedback">
            {v.reveal && <><strong>{v.reveal.choice === v.reveal.answer ? `Bonne réponse ! +${v.reveal.gained} points.` : v.reveal.choice === null ? 'Temps écoulé.' : 'Mauvaise réponse.'}</strong> {v.reveal.explanation}</>}
          </div>
          {v.phase === 'reveal'
            ? <div><Button variant="primary" loading={busy} onClick={() => void send('next', {})}>{v.index === v.total ? 'Terminer la manche' : 'Question suivante'}</Button></div>
            : <p className="small faint">Le chronomètre continue même si vous quittez la page. Vous pouvez faire une pause entre deux questions.</p>}
        </>}
      </section>
    </div>
  );
}
