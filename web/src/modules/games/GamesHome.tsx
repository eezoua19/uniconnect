import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, ErrorBox, ListSkeleton, PageHead, Tabs } from '../../components/ui';
import { I } from '../../components/icons';
import { SOLO, soloInfo } from './catalog';
import { Author } from './Author';
import { TeamBoard, type Team } from './TeamBoard';
import { TournamentCard, type TournamentSummary } from './Tournaments';

interface Stats {
  games: number; xp: number; streak: number; wins: number;
  badges: { code: string; label: string; hint: string; earned: boolean }[];
  recent: { game: string; subject: string | null; score: number; max_score: number; multiplayer: number; rank: number | null; players: number | null; played_at: string }[];
}
const gameName = (g: string) => soloInfo(g)?.title ?? (g === 'duel' ? 'Duel à deux' : g === 'salon' ? 'Salon de quiz' : g === 'tournoi' ? 'Tournoi' : g);

export function GamesHome() {
  const { can } = useAuth();
  const stats = useQuery({ queryKey: ['games', 'me'], queryFn: () => api.get<Stats>('/games/me') });
  const [period, setPeriod] = useState<'week' | 'all'>('week');
  const [by, setBy] = useState<'player' | 'promo' | 'program'>('player');
  const board = useQuery({ queryKey: ['games', 'leaderboard', period, by], queryFn: () => api.get<any[]>(`/games/leaderboard?period=${period}&by=${by}`) });
  const tournaments = useQuery({ queryKey: ['tournaments'], queryFn: () => api.get<TournamentSummary[]>('/tournaments') });
  const live = tournaments.data?.filter((t) => t.status !== 'ended').slice(0, 2) ?? [];
  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      <PageHead eyebrow="UniJeux" title="Jeux" subtitle="Révisez en vous amusant : seul pour progresser, à plusieurs pour vous mesurer." />

      {stats.isLoading ? <ListSkeleton rows={2} /> : stats.error ? <ErrorBox error={stats.error} retry={() => stats.refetch()} /> : (
        <section className="grid cols-4" aria-label="Ma progression aux jeux">
          <div className="card"><div className="eyebrow">Parties jouées</div><div className="stat">{stats.data!.games}</div></div>
          <div className="card"><div className="eyebrow">Points gagnés</div><div className="stat">{stats.data!.xp}</div></div>
          <div className="card"><div className="eyebrow">Jours d’affilée</div><div className="stat">{stats.data!.streak}<small> j</small></div></div>
          <div className="card"><div className="eyebrow">Victoires à plusieurs</div><div className="stat">{stats.data!.wins}</div></div>
        </section>
      )}

      <section className="stack" style={{ ['--gap' as any]: '12px' }} aria-labelledby="tournaments-title">
        <div className="row spread wrap"><h2 id="tournaments-title" className="h3">Tournois entre filières</h2><Link to="/jeux/tournois">Tous les tournois</Link></div>
        {live.length > 0 ? <div className="grid cols-2">{live.map((t) => <TournamentCard key={t.id} t={t} />)}</div>
          : <p className="muted small">{tournaments.isLoading ? 'Chargement…' : 'Aucun tournoi en cours pour l’instant.'}</p>}
      </section>

      <section className="stack" style={{ ['--gap' as any]: '12px' }} aria-labelledby="live-title">
        <h2 id="live-title" className="h3">À plusieurs</h2>
        <div className="grid cols-2">
          <Link to="/jeux/live/duel" className="card game-tile"><span className="game-ico"><I.users size={22} /></span><div><strong>Duel à deux</strong><p className="small muted">Mêmes questions en même temps : le plus rapide et le plus juste gagne.</p></div></Link>
          <Link to="/jeux/live/salon" className="card game-tile"><span className="game-ico"><I.megaphone size={22} /></span><div><strong>Salon de quiz</strong><p className="small muted">Un code à partager, jusqu’à dix joueurs, classement après chaque question.</p></div></Link>
        </div>
      </section>

      <section className="stack" style={{ ['--gap' as any]: '12px' }} aria-labelledby="solo-title">
        <h2 id="solo-title" className="h3">En solo</h2>
        <div className="grid cols-3">
          {SOLO.map((g) => { const Icon = I[g.icon]; return (
            <Link key={g.id} to={`/jeux/solo/${g.id}`} className="card game-tile"><span className="game-ico"><Icon size={22} /></span>
              <div><strong>{g.title}</strong><p className="small muted">{g.blurb}</p><span className="small faint">≈ {g.minutes}</span></div></Link>
          ); })}
        </div>
      </section>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section className="card" aria-labelledby="badges-title"><div className="card-head"><h4 id="badges-title">Mes badges</h4></div>
          {stats.data ? <ul className="badge-list">{stats.data.badges.map((b) => <li key={b.code} className={b.earned ? 'is-earned' : ''}><Badge kind={b.earned ? 'success' : undefined}>{b.earned ? '✓ ' : ''}{b.label}</Badge><span className="small muted">{b.hint}</span></li>)}</ul> : <ListSkeleton rows={2} />}
          {stats.data && stats.data.recent.length > 0 && <><h5 className="eyebrow" style={{ marginTop: 16 }}>Dernières parties</h5>
            <ul className="plain-list">{stats.data.recent.slice(0, 5).map((r, i) => <li key={i} className="row spread small"><span>{gameName(r.game)}{r.subject ? ` · ${r.subject}` : ''}</span><span>{r.multiplayer ? `${r.rank}ᵉ sur ${r.players} · ` : ''}{r.score} pts</span></li>)}</ul></>}
        </section>
        <section className="card" aria-labelledby="board-title"><div className="card-head"><h4 id="board-title">Classement des parties à plusieurs</h4></div>
          <Tabs value={period} onChange={setPeriod} items={[{ id: 'week', label: '7 jours' }, { id: 'all', label: 'Depuis le début' }]} />
          <Tabs value={by} onChange={setBy} items={[{ id: 'player', label: 'Joueurs' }, { id: 'promo', label: 'Promos' }, { id: 'program', label: 'Filières' }]} />
          {board.isLoading ? <ListSkeleton rows={3} /> : board.error ? <ErrorBox error={board.error} retry={() => board.refetch()} /> : board.data!.length === 0
            ? <p className="muted small">Personne n’a encore joué à plusieurs. Lancez un duel ou un salon !</p>
            : by !== 'player' ? <TeamBoard teams={(board.data as Team[]).slice(0, 10)} />
            : <ol className="live-board">{board.data!.slice(0, 10).map((r) => <li key={r.id} className={r.me ? 'is-me' : ''}><span className="live-rank">{r.rank}</span><span className="grow">{r.name}</span><span className="faint small">{r.wins} victoire{r.wins > 1 ? 's' : ''}</span><strong>{r.points}</strong></li>)}</ol>}
          <p className="small faint">Seules les parties à plusieurs comptent : leurs points sont calculés par le serveur, pas par l’appareil.{by !== 'player' && ' Une équipe additionne ses cinq meilleurs joueurs.'}</p>
        </section>
      </div>

      {can('games.author') && <Author />}
    </div>
  );
}
