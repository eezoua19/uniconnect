import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth';
import { dismissGroupError, dismissRing, flipGroupCamera, joinGroupCall, leaveGroupCall, minimizeGroupCall, setGroupCallUser, toggleGroupCamera, toggleGroupMute, useGroupCall, type Peer } from '../../lib/groupCall';
import { I } from '../../components/icons';
import { RemoteAudio, Stream, useClock, useDraggable, useRingtone } from './CallLayer';

const initials = (name: string) => name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function Tile({ p }: { p: Peer }) {
  return (
    <div className="gcall-tile" data-testid="gcall-peer" data-status={p.status}>
      {p.cam && p.stream ? <Stream stream={p.stream} muted className="gcall-video" label={`Vidéo de ${p.name}`} /> : <span className="avatar call-avatar big" aria-hidden="true">{initials(p.name)}</span>}
      <RemoteAudio stream={p.stream} />
      <span className="gcall-name">{p.muted && <I.micOff size={13} />}{p.name}{p.status === 'connecting' ? ' · connexion…' : p.status === 'failed' ? ' · injoignable' : ''}</span>
    </div>
  );
}

/** Appel de groupe : sonnerie, vignettes des participants et commandes. Reste affiché pendant qu'on parcourt l'application. */
export function GroupCallLayer() {
  const g = useGroupCall();
  const { me } = useAuth();
  const nav = useNavigate();
  const clock = useClock(g.phase === 'active' ? g.startedAt : null);
  useEffect(() => { setGroupCallUser(me!.user.id); }, [me]);
  useRingtone(!!g.ring);
  useEffect(() => { if (!g.error) return; const t = window.setTimeout(dismissGroupError, 7000); return () => window.clearTimeout(t); }, [g.error]);
  const join = (video: boolean) => { const r = g.ring!; nav(`/chat/${r.conversationId}`); void joinGroupCall(r.conversationId, r.title, video); };
  const mini = useDraggable(g.minimized, g.phase);
  const people = g.peers.length + 1;
  const status = g.phase === 'joining' ? 'Connexion…' : g.peers.length ? `${people} participants · ${clock}` : 'En attente des autres…';

  return (
    <>
      {g.error && <div className="call-notice" role="status"><span>{g.error}</span><button className="btn btn-ghost btn-sm" onClick={dismissGroupError} aria-label="Fermer le message">Fermer</button></div>}
      {g.ring && g.phase === 'idle' && (
        <div className="call-incoming" role="alertdialog" aria-labelledby="gcall-in-title" aria-describedby="gcall-in-desc">
          <span className="avatar call-avatar pulse" aria-hidden="true"><I.users size={20} /></span>
          <div className="grow" style={{ minWidth: 0 }}><strong id="gcall-in-title">{g.ring.title}</strong><div id="gcall-in-desc" className="small muted">{g.ring.from} lance un appel {g.ring.video ? 'vidéo' : 'vocal'}</div></div>
          <button className="call-btn call-decline" onClick={dismissRing} aria-label="Ignorer l’appel de groupe"><I.phoneOff size={20} /></button>
          <button className="call-btn call-accept" onClick={() => join(g.ring!.video)} aria-label="Rejoindre l’appel de groupe" autoFocus>{g.ring.video ? <I.video size={20} /> : <I.phone size={20} />}</button>
        </div>
      )}
      {g.phase !== 'idle' && (
        <section ref={mini.ref} {...(g.minimized ? mini.handlers : {})} className={`gcall ${g.minimized ? 'is-mini' : ''}`} role="dialog" aria-label={`Appel de groupe ${g.title}`}>
          <div className="gcall-head"><strong>{g.title}</strong><span role="status" aria-live="polite">{status}</span></div>
          <div className="gcall-grid" data-count={people}>
            {g.peers.map((p) => <Tile key={p.id} p={p} />)}
            <div className="gcall-tile is-me">
              {g.cam && g.local ? <Stream stream={g.local} muted className={`gcall-video ${g.facing === 'user' ? 'is-mirror' : ''}`} label="Votre caméra" /> : <span className="avatar call-avatar big" aria-hidden="true">{initials(`${me!.user.first_name} ${me!.user.last_name}`)}</span>}
              <span className="gcall-name">{g.muted && <I.micOff size={13} />}Vous</span>
            </div>
          </div>
          <div className="gcall-controls">
            <button className={`call-btn ${g.muted ? 'is-on' : ''}`} onClick={toggleGroupMute} aria-pressed={g.muted} aria-label={g.muted ? 'Réactiver le micro' : 'Couper le micro'}>{g.muted ? <I.micOff size={20} /> : <I.mic size={20} />}</button>
            <button className={`call-btn ${g.cam ? '' : 'is-on'}`} onClick={() => void toggleGroupCamera()} aria-pressed={!g.cam} aria-label={g.cam ? 'Couper la caméra' : 'Allumer la caméra'}>{g.cam ? <I.video size={20} /> : <I.videoOff size={20} />}</button>
            {g.cam && /Android|iPhone|iPad/.test(navigator.userAgent) && <button className="call-btn gcall-flip" onClick={() => void flipGroupCamera()} aria-label="Changer de caméra (avant ou arrière)"><I.refresh size={20} /></button>}
            <button className="call-btn" onClick={() => minimizeGroupCall(!g.minimized)} aria-pressed={g.minimized} aria-label={g.minimized ? 'Agrandir l’appel' : 'Réduire l’appel'}>{g.minimized ? <I.maximize size={20} /> : <I.minimize size={20} />}</button>
            <button className="call-btn call-decline" onClick={leaveGroupCall} aria-label="Quitter l’appel"><I.phoneOff size={20} /></button>
          </div>
        </section>
      )}
    </>
  );
}
