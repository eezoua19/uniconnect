export interface Team { rank: number; key: string; code: string; name: string; points: number; players: number; mine: boolean }

/** Classement d'équipes (filières ou promos) : une barre proportionnelle au score de la première. */
export function TeamBoard({ teams }: { teams: Team[] }) {
  const best = Math.max(1, ...teams.map((t) => t.points));
  return (
    <ol className="live-board">{teams.map((t) => (
      <li key={t.key} className={t.mine ? 'is-me' : ''}><span className="live-rank">{t.rank}</span>
        <span className="grow team-line"><span><strong>{t.code}</strong> <span className="small">{t.name}</span></span>
          <span className="team-bar" aria-hidden="true"><span style={{ width: `${(t.points / best) * 100}%` }} /></span>
          <span className="small faint">{t.players} joueur{t.players > 1 ? 's' : ''}{t.mine ? ' · mon équipe' : ''}</span></span>
        <strong className="tnum">{t.points}</strong></li>
    ))}</ol>
  );
}
