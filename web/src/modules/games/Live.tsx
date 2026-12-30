import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { getSocket, onSocket } from '../../lib/socket';
import { Button, Empty, PageHead, Progress, useToast } from '../../components/ui';
import { I } from '../../components/icons';

interface LivePlayer { id: number; name: string; score: number; answered: boolean; connected: boolean }
interface LiveState {
  code: string; mode: 'duel' | 'salon'; hostId: number; subject: string | null; total: number; seconds: number; phase: 'lobby' | 'question' | 'reveal' | 'done'; index: number; capacity: number | null; serverNow: number;
  players: LivePlayer[]; playerCount?: number; answeredCount?: number; question?: { q: string; choices: string[] }; deadline?: number;
  reveal?: { answer: number; explanation: string | null; results: { id: number; choice: number | null; correct: boolean; gained: number }[] };
  ranking?: { id: number; name: string; score: number; rank: number }[]; forfeit?: number | null;
}
const KEY = 'uc.game.code';

/** Envoie un événement au serveur et attend sa réponse ; patiente un peu si la connexion temps réel n'est pas encore prête. */
function send(ev: string, payload: object): Promise<any> {
  return new Promise((resolve) => {
    let tries = 0;
    const go = () => {
      const s = getSocket();
      if (s?.connected) {
        const t = window.setTimeout(() => resolve({ ok: false, error: 'Le serveur ne répond pas' }), 8000);
        s.emit(ev, payload, (r: any) => { window.clearTimeout(t); resolve(r ?? { ok: false, error: 'Pas de réponse' }); });
      } else if (++tries > 40) resolve({ ok: false, error: 'Connexion temps réel indisponible. Rechargez la page.' });
      else window.setTimeout(go, 250);
    };
    go();
  });
}

export function LivePage() {
  const { mode: modeParam } = useParams();
  const duel = modeParam === 'duel';
  const toast = useToast();
  const [st, setSt] = useState<LiveState | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [skew, setSkew] = useState(0);              // écart entre l'horloge du serveur et celle de l'appareil
  const [now, setNow] = useState(Date.now());
  const [subject, setSubject] = useState(''), [count, setCount] = useState(10), [maxPlayers, setMaxPlayers] = useState('10'), [seconds, setSeconds] = useState(20), [code, setCode] = useState('');
  const myId = useAuth().me?.user.id;
  const subjects = useQuery({ queryKey: ['games', 'subjects', 'live'], queryFn: () => api.get<{ subject: string; n: number }[]>('/games/subjects?kinds=qcm,vf') });

  const apply = useCallback((s: LiveState) => {
    setSkew(s.serverNow - Date.now());
    setSt((prev) => {
      if (prev && (prev.index !== s.index || prev.phase !== s.phase)) setPicked(null);
      return s;
    });
    sessionStorage.setItem(KEY, s.code);
    if (s.phase === 'done') sessionStorage.removeItem(KEY);
  }, []);

  useEffect(() => {
    const offState = onSocket('game:state', apply);
    const offClosed = onSocket('game:closed', (p: { code: string; reason: string }) => {
      sessionStorage.removeItem(KEY); setSt(null); setPicked(null);
      if (p?.reason) toast(p.reason, 'info');
    });
    // Retour dans une partie en cours après un rechargement
    const saved = sessionStorage.getItem(KEY);
    if (saved) void send('game:join', { code: saved }).then((r) => { if (r.ok) apply(r.state); else sessionStorage.removeItem(KEY); });
    return () => { offState(); offClosed(); };
  }, [apply, toast]);

  useEffect(() => { if (st?.phase !== 'question') return; const t = window.setInterval(() => setNow(Date.now()), 200); return () => window.clearInterval(t); }, [st?.phase, st?.index]);

  const run = async (ev: string, payload: object, then?: (r: any) => void) => {
    setBusy(true);
    const r = await send(ev, payload);
    setBusy(false);
    if (!r.ok) toast(r.error ?? 'Action impossible', 'error'); else then?.(r);
    return r;
  };
  const create = () => run('game:create', { mode: duel ? 'duel' : 'salon', subject: subject || null, count, seconds, ...(duel ? {} : { max: maxPlayers === 'illimite' ? 'illimite' : Number(maxPlayers) }) }, (r) => apply(r.state));
  const join = () => run('game:join', { code: code.trim() }, (r) => apply(r.state));
  const answer = async (k: number) => {
    if (!st || picked !== null) return;
    setPicked(k);
    const r = await send('game:answer', { code: st.code, choice: k });
    if (!r.ok) { setPicked(null); toast(r.error ?? 'Réponse refusée', 'error'); }
  };
  const leave = async () => { if (st) await send('game:leave', { code: st.code }); sessionStorage.removeItem(KEY); setSt(null); setPicked(null); };

  const title = duel ? 'Duel à deux' : 'Salon de quiz';
  const head = <PageHead eyebrow="UniJeux" title={title} subtitle={duel ? 'Mêmes questions, en même temps : le plus rapide et le plus juste gagne.' : 'Jusqu’à dix joueurs, un code à partager, le classement après chaque question.'} actions={<Link className="btn btn-ghost" to="/jeux">Tous les jeux</Link>} />;

  if (!st) {
    return (
      <div className="stack" style={{ ['--gap' as any]: '20px' }}>{head}
        <div className="grid cols-2" style={{ alignItems: 'start' }}>
          <section className="card game-card"><h2 className="game-q">{duel ? 'Défier quelqu’un' : 'Animer un salon'}</h2>
            <div className="field"><label htmlFor="lv-subject">Matière</label>
              <select id="lv-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">Toutes les matières</option>{subjects.data?.map((s) => <option key={s.subject} value={s.subject}>{s.subject} ({s.n})</option>)}</select></div>
            <div className="row wrap">
              <div className="field"><label htmlFor="lv-count">Questions</label><select id="lv-count" className="input" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[5, 10, 15, 20].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
              <div className="field"><label htmlFor="lv-sec">Secondes par question</label><select id="lv-sec" className="input" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>{[10, 15, 20, 30, 45].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
            </div>
            {!duel && <div className="field"><label htmlFor="lv-max">Nombre de joueurs maximum</label><select id="lv-max" className="input" value={maxPlayers} onChange={(e) => setMaxPlayers(e.target.value)}>{['10', '25', '50', '100'].map((n) => <option key={n} value={n}>{n} joueurs</option>)}<option value="illimite">Illimité</option></select></div>}
            <Button variant="primary" loading={busy} onClick={() => void create()}>{duel ? 'Créer le duel' : 'Créer le salon'}</Button>
          </section>
          <section className="card game-card"><h2 className="game-q">Rejoindre avec un code</h2>
            <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void join(); }}>
              <input className="input grow code-input" aria-label="Code de la partie" placeholder="ABCDE" maxLength={5} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
              <Button type="submit" variant="secondary" loading={busy} disabled={code.trim().length < 5}>Rejoindre</Button>
            </form>
            <p className="small muted">Demandez le code de cinq caractères à la personne qui a créé la partie.</p>
          </section>
        </div>
      </div>
    );
  }

  const isHost = myId === st.hostId;
  const left = st.deadline ? Math.max(0, Math.ceil((st.deadline - (now + skew)) / 1000)) : 0;
  const sorted = [...st.players].sort((a, b) => b.score - a.score);
  // Avec beaucoup de joueurs : les dix premiers, plus soi-même
  const board = sorted.length > 12 ? [...sorted.slice(0, 10), ...(sorted.slice(10).filter((p) => p.id === myId))] : sorted;
  const hidden = sorted.length - board.length;

  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>{head}
      <section className="card game-card" aria-label={`Partie ${st.code}`}>
        <div className="row spread small"><span>Code <strong className="live-code">{st.code}</strong>{st.subject ? ` · ${st.subject}` : ''}</span><Button size="sm" variant="ghost" onClick={() => void leave()}>Quitter</Button></div>

        {st.phase === 'lobby' && <>
          <h2 className="game-q">En attente des joueurs</h2>
          <p className="muted small">{st.playerCount ?? st.players.length}{st.capacity ? ` / ${st.capacity}` : ""} joueur{(st.playerCount ?? st.players.length) > 1 ? "s" : ""}{st.capacity ? "" : " (sans limite)"} · {st.total} questions · {st.seconds} s par question. Partagez le code <strong>{st.code}</strong>.</p>
          <ul className="live-players">{st.players.map((p) => <li key={p.id}><I.users size={16} /> {p.name}{p.id === st.hostId ? ' (organisateur)' : ''}</li>)}{st.playerCount !== undefined && st.playerCount > st.players.length && <li className="muted">… et {st.playerCount - st.players.length} autres joueurs</li>}</ul>
          {isHost ? <Button variant="primary" loading={busy} disabled={st.players.length < 2} onClick={() => void run('game:start', { code: st.code })}>{st.players.length < 2 ? 'Il faut au moins deux joueurs' : 'Lancer la partie'}</Button>
            : <p role="status" className="muted">L’organisateur lancera la partie dans un instant…</p>}
        </>}

        {(st.phase === 'question' || st.phase === 'reveal') && st.question && <>
          <div className="row spread small"><span>Question {st.index} sur {st.total}</span>{st.phase === 'question' && <span className={`badge ${left <= 5 ? 'danger' : 'accent'}`} role="timer" aria-label={`Temps restant ${left} secondes`}>{left} s</span>}</div>
          {st.phase === 'question' && <Progress value={(left / st.seconds) * 100} kind={left <= 5 ? 'warning' : undefined} label={`Temps restant : ${left} secondes`} />}
          <h2 className="game-q">{st.question.q}</h2>
          <div className="game-choices" role="group" aria-label="Réponses">
            {st.question.choices.map((c, k) => {
              const rv = st.reveal;
              const cls = rv ? (k === rv.answer ? 'is-right' : k === picked ? 'is-wrong' : '') : k === picked ? 'is-picked' : '';
              return <button key={k} type="button" className={`game-choice ${cls}`} disabled={st.phase !== 'question' || picked !== null} onClick={() => void answer(k)}>{c}</button>;
            })}
          </div>
          <div role="status" aria-live="polite" className="game-feedback">
            {st.phase === 'question' && picked !== null && 'Réponse envoyée. En attente des autres joueurs…'}
            {st.reveal && (() => { const mine = st.reveal.results.find((r) => r.id === myId); return <><strong>{mine?.correct ? `Bonne réponse ! +${mine.gained} points.` : mine?.choice == null ? 'Pas de réponse.' : 'Mauvaise réponse.'}</strong> {st.reveal.explanation}</>; })()}
          </div>
          <ol className="live-board" aria-label="Classement provisoire">
            {board.map((p) => { const gain = st.reveal?.results.find((r) => r.id === p.id)?.gained; return <li key={p.id} className={p.id === myId ? 'is-me' : ''}><span className="grow">{p.name}{!p.connected ? ' (déconnecté)' : ''}{st.phase === 'question' && p.answered ? ' ✓' : ''}</span>{gain ? <span className="faint">+{gain}</span> : null}<strong>{p.score}</strong></li>; })}
          </ol>
          {hidden > 0 && <p className="small faint">… et {hidden} autre{hidden > 1 ? "s" : ""} joueur{hidden > 1 ? "s" : ""}.</p>}
        </>}

        {st.phase === 'done' && st.ranking && <>
          <h2 className="game-q">{st.forfeit ? 'Partie terminée par un abandon' : 'Partie terminée'}</h2>
          <ol className="live-board" aria-label="Classement final">
            {st.ranking.map((p) => <li key={p.id} className={p.id === myId ? 'is-me' : ''}><span className="live-rank">{p.rank}</span><span className="grow">{p.name}</span><strong>{p.score}</strong></li>)}
          </ol>
          <p className="muted">{st.ranking.find((p) => p.id === myId)?.rank === 1 ? 'Victoire ! 🏆' : 'Bien joué, une revanche ?'}</p>
          <div className="row wrap"><Button variant="primary" onClick={() => void leave()}>Nouvelle partie</Button><Link className="btn btn-secondary" to="/jeux">Tous les jeux</Link></div>
        </>}
      </section>
    </div>
  );
}
export function LiveNotFound() { return <Empty title="Mode inconnu">Ce mode n’existe pas. <Link to="/jeux">Retour aux jeux</Link></Empty>; }
