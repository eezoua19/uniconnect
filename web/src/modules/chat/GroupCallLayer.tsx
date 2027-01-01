import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth';
import { dismissGroupError, dismissRing, flipGroupCamera, joinGroupCall, leaveGroupCall, minimizeGroupCall, setGroupCallUser, startGroupImages, startGroupShare, stepGroupImage, groupSlideLaser, groupSlideAspect, stopGroupShare, toggleGroupCamera, toggleGroupHand, toggleGroupMute, useGroupCall, type Peer } from '../../lib/groupCall';
import { imageShareSupported, shareSupported } from '../../lib/imageShare';
import { LaserPad } from './LaserPad';
import { I } from '../../components/icons';
import { captionsSupported, pauseCaptionsForMute, setSendCaptions, setShowCaptions, useCaptions } from '../../lib/captions';
import { RemoteAudio, Stream, useClock, useDraggable, useFullscreen, useRingtone, useZoom } from './CallLayer';

const initials = (name: string) => name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function Tile({ p, speaking, first }: { p: Peer; speaking: boolean; first: boolean }) {
  return (
    <div className={`gcall-tile ${speaking ? 'is-speaking' : ''} ${first ? 'is-first' : ''}`} data-testid="gcall-peer" data-status={p.status}>
      {p.cam && p.stream ? <Stream stream={p.stream} muted className="gcall-video" label={`Vidéo de ${p.name}`} /> : <span className="avatar call-avatar big" aria-hidden="true">{initials(p.name)}</span>}
      <RemoteAudio stream={p.stream} />
      <span className="gcall-name">{p.muted && <I.micOff size={13} />}{p.name}{p.status === 'connecting' ? ' · connexion…' : p.status === 'failed' ? ' · injoignable' : ''}</span>
      {p.hand > 0 && <span className="gcall-hand" role="img" aria-label={`${p.name} lève la main`}>✋</span>}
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
  const shown = g.peers.find((p) => p.share);   // la personne dont on voit l'écran
  const mini = useDraggable(g.minimized, `${g.phase}-${!!shown}`);
  const full = useFullscreen(mini.ref);
  const pick = useRef<HTMLInputElement>(null);
  const [turn, setTurn] = useState(0);
  const [clean, setClean] = useState(false);   // un toucher sur l'écran reçu masque les boutons pour tout voir
  const zoom = useZoom(!!shown && !g.minimized, `${shown?.id}-${turn}-${g.minimized}`, () => setClean((v) => !v));
  const bare = clean && !!shown && !g.minimized;
  const shareText = g.share === 'image' ? `Tu présentes${g.shareCount > 1 ? ` (page ${g.shareIndex + 1} sur ${g.shareCount})` : ''}` : g.share ? 'Tu partages ton écran' : shown ? `${shown.name} ${shown.share === 'image' ? 'présente un document' : 'partage son écran'}` : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps -- remise à zéro quand l'identité du partage change ; `shown` est recalculé à chaque rendu
  useEffect(() => { if (!shown) { setTurn(0); setClean(false); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); } }, [shown?.id]);
  const cap = useCaptions();
  useEffect(() => { pauseCaptionsForMute(g.muted); }, [g.muted]);
  const people = g.peers.length + 1;
  // mains levées, dans l'ordre où elles l'ont été : on sait à qui donner la parole
  const hands = g.peers.filter((p) => p.hand).sort((a, b) => a.hand - b.hand).map((p) => p.name.split(' ')[0]);
  const talking = g.speaking.includes(g.speaker ?? 0) ? g.peers.find((p) => p.id === g.speaker)?.name.split(' ')[0] : null;
  const status = g.phase === 'joining' ? 'Connexion…' : g.peers.length ? `${g.minimized && talking ? `${talking} parle` : `${people} participants`} · ${clock}` : 'En attente des autres…';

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
        <section ref={mini.ref} {...(g.minimized ? mini.handlers : {})} className={`gcall ${g.minimized ? 'is-mini' : ''} ${shown ? 'has-stage' : ''} ${bare ? 'is-bare' : ''}`} role="dialog" aria-label={`Appel de groupe ${g.title}`}>
          <div className="gcall-head"><strong>{g.title}</strong><span role="status" aria-live="polite">{status}</span>
            {g.phase === 'active' && captionsSupported() && !g.minimized && <button type="button" className={`btn btn-sm gcall-cc ${cap.show ? 'is-on' : ''}`} onClick={() => setShowCaptions(!cap.show)} aria-pressed={cap.show} aria-label={cap.show ? 'Masquer les sous-titres' : 'Afficher les sous-titres'}><I.captions size={16} /> Sous-titres</button>}
          </div>
          {shareText && <div className="gcall-share" role="status">{shareText}</div>}
          {g.phase === 'active' && cap.show && (
            <div className="gcall-captions" role="log" aria-live="polite" aria-label="Sous-titres de l’appel" data-testid="gcall-captions">
              {cap.lines.length === 0 && <span className="faint">Les sous-titres apparaîtront ici quand quelqu’un activera la transcription de sa voix.</span>}
              {cap.lines.map((l) => <p key={l.userId}><strong>{l.name.split(' ')[0]} :</strong> {l.text}</p>)}
            </div>
          )}
          {g.phase === 'active' && cap.show && !g.minimized && (
            <div className="gcall-cap-opts">
              <label className="check"><input type="checkbox" checked={cap.send} disabled={g.muted && !cap.send} onChange={(e) => setSendCaptions(e.target.checked)} /> Transcrire ma voix pour les autres</label>
              <span className="small faint">Ton navigateur fait la transcription : sur Chrome et Edge, l’audio est envoyé à son fournisseur. Seul le texte est transmis aux participants, sans être enregistré.{g.muted ? ' Ton micro est coupé : rien n’est transcrit.' : ''}</span>
              {cap.error && <span className="small" role="alert">{cap.error}</span>}
            </div>
          )}
          {hands.length > 0 && <div className="gcall-share is-hand" role="status">✋ {hands.join(', ')} {hands.length > 1 ? 'lèvent' : 'lève'} la main</div>}
          {shown && <div className="gcall-stage"><div ref={zoom.ref} className="call-stage" {...zoom.handlers}><div className="call-zoom" style={zoom.style}><Stream stream={shown.stream} muted className={`call-remote is-screen${turn ? ` rot-${turn}` : ''}`} label={shown.share === 'image' ? `Image montrée par ${shown.name}` : `Écran partagé par ${shown.name}`} /></div></div></div>}
          <div className="gcall-grid" data-count={people}>
            {g.peers.map((p) => <Tile key={p.id} p={p} speaking={g.speaking.includes(p.id)} first={p.id === g.speaker} />)}
            <div className={`gcall-tile is-me ${g.speaking.includes(me!.user.id) ? 'is-speaking' : ''}`}>
              {g.share === 'image' ? <LaserPad stream={g.shared} aspect={groupSlideAspect()} onPoint={groupSlideLaser} fit label="Ce que tu présentes : touche pour montrer un point aux autres" /> : g.cam && g.local ? <Stream stream={g.local} muted className={`gcall-video ${g.facing === 'user' ? 'is-mirror' : ''}`} label="Ta caméra" /> : <span className="avatar call-avatar big" aria-hidden="true">{initials(`${me!.user.first_name} ${me!.user.last_name}`)}</span>}
              <span className="gcall-name">{g.muted && <I.micOff size={13} />}Toi</span>
              {g.hand && <span className="gcall-hand" aria-hidden="true">✋</span>}
            </div>
          </div>
          <input ref={pick} type="file" accept="image/*,application/pdf,.pdf" multiple hidden aria-hidden="true" tabIndex={-1} data-testid="gcall-images" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void startGroupImages(f); }} />
          <div className="gcall-controls">
            <button className={`call-btn ${g.muted ? 'is-on' : ''}`} onClick={toggleGroupMute} aria-pressed={g.muted} aria-label={g.muted ? 'Réactiver le micro' : 'Couper le micro'}>{g.muted ? <I.micOff size={20} /> : <I.mic size={20} />}</button>
            <button className={`call-btn ${g.cam ? '' : 'is-on'}`} onClick={() => void toggleGroupCamera()} aria-pressed={!g.cam} aria-label={g.cam ? 'Couper la caméra' : 'Allumer la caméra'}>{g.cam ? <I.video size={20} /> : <I.videoOff size={20} />}</button>
            {g.phase === 'active' && <button className={`call-btn gcall-hand-btn ${g.hand ? 'is-on' : ''}`} onClick={toggleGroupHand} aria-pressed={g.hand} aria-label={g.hand ? 'Baisser la main' : 'Lever la main'}><span aria-hidden="true">✋</span></button>}
            {g.cam && /Android|iPhone|iPad/.test(navigator.userAgent) && <button className="call-btn gcall-flip" onClick={() => void flipGroupCamera()} aria-label="Changer de caméra (avant ou arrière)"><I.refresh size={20} /></button>}
            {g.shareCount > 1 && !g.minimized && <>
              <button className="call-btn" onClick={() => void stepGroupImage(-1)} disabled={g.shareIndex === 0} aria-label="Page précédente"><I.prev size={20} /></button>
              <button className="call-btn" onClick={() => void stepGroupImage(1)} disabled={g.shareIndex === g.shareCount - 1} aria-label="Page suivante"><I.next size={20} /></button>
            </>}
            {g.share ? <button className="call-btn is-on" onClick={() => void stopGroupShare()} aria-pressed="true" aria-label={g.share === 'image' ? 'Arrêter la présentation' : 'Arrêter le partage d’écran'}>{g.share === 'image' ? <I.picture size={20} /> : <I.screen size={20} />}</button>
              : g.phase === 'active' && !g.minimized && !shown && (shareSupported() ? <button className="call-btn" onClick={() => void startGroupShare()} aria-label="Partager mon écran"><I.screen size={20} /></button>
                : imageShareSupported() && <button className="call-btn" onClick={() => pick.current?.click()} title="Un téléphone ou une tablette ne peut pas partager tout l’écran : présente un PDF, une capture ou une photo" aria-label="Présenter un document ou une image"><I.picture size={20} /></button>)}
            {shown && !g.minimized && <>
              <button className="call-btn" onClick={() => setTurn((turn + 90) % 360)} aria-label="Pivoter l’image reçue d’un quart de tour"><I.rotate size={20} /></button>
              <button className={`call-btn ${zoom.zoom > 1 ? 'is-on' : ''}`} onClick={zoom.cycle} aria-label={`Agrandir les détails (zoom actuel × ${zoom.zoom.toFixed(1).replace('.', ',')})`}><I.zoomIn size={20} /></button>
              {document.fullscreenEnabled && <button className={`call-btn ${full.full ? 'is-on' : ''}`} onClick={full.toggle} aria-pressed={full.full} aria-label={full.full ? 'Quitter le plein écran' : 'Plein écran'}><I.fullscreen size={20} /></button>}
            </>}
            <button className="call-btn" onClick={() => { full.exit(); minimizeGroupCall(!g.minimized); }} aria-pressed={g.minimized} aria-label={g.minimized ? 'Agrandir l’appel' : 'Réduire l’appel'}>{g.minimized ? <I.maximize size={20} /> : <I.minimize size={20} />}</button>
            <button className="call-btn call-decline" onClick={leaveGroupCall} aria-label="Quitter l’appel"><I.phoneOff size={20} /></button>
          </div>
        </section>
      )}
    </>
  );
}
