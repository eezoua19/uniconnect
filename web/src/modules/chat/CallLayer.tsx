import { useEffect, useRef, useState } from 'react';
import { acceptCall, declineCall, dismissCallNotice, flipCamera, hangup, rotateView, shareSupported, startShare, stopShare, toggleCamera, toggleMinimize, toggleMute, useCall } from '../../lib/call';
import { I } from '../../components/icons';
import { playRingtone } from '../../lib/ringtone';

/** Sonnerie choisie par la personne (voir Profil › Notifications), tant qu'un appel entrant attend une réponse. Silencieuse si le navigateur refuse l'audio avant tout geste. */
function useRingtone(on: boolean) {
  useEffect(() => { if (!on) return; return playRingtone(); }, [on]);
}

function useClock(since: number | null) {
  const [, tick] = useState(0);
  useEffect(() => { if (!since) return; const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, [since]);
  if (!since) return '';
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function Stream({ stream, muted, className, label, videoRef }: { stream: MediaStream | null; muted?: boolean; className?: string; label?: string; videoRef?: React.RefObject<HTMLVideoElement | null> }) {
  const own = useRef<HTMLVideoElement>(null);
  const ref = (videoRef ?? own) as React.RefObject<HTMLVideoElement>;
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream, ref]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={label} />;
}

/** Fenêtre réduite déplaçable : reste dans l'écran même quand on pivote le téléphone ou redimensionne la fenêtre. */
function useDraggable() {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);
  const apply = () => {
    const el = ref.current; if (!el || !pos.current) return;
    const maxX = Math.max(0, window.innerWidth - el.offsetWidth), maxY = Math.max(0, window.innerHeight - el.offsetHeight);
    pos.current = { x: Math.min(Math.max(0, pos.current.x), maxX), y: Math.min(Math.max(0, pos.current.y), maxY) };
    el.style.left = `${pos.current.x}px`; el.style.top = `${pos.current.y}px`; el.style.right = 'auto'; el.style.bottom = 'auto';
  };
  useEffect(() => {
    window.addEventListener('resize', apply); window.addEventListener('orientationchange', apply);
    return () => { window.removeEventListener('resize', apply); window.removeEventListener('orientationchange', apply); };
  }, []);
  return {
    ref,
    handlers: {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        if ((e.target as HTMLElement).closest('button')) return;
        const r = e.currentTarget.getBoundingClientRect();
        drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!drag.current || drag.current.id !== e.pointerId) return;
        pos.current = { x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }; apply();
      },
      onPointerUp: () => { drag.current = null; },
      onPointerCancel: () => { drag.current = null; },
    },
  };
}

export function CallLayer() {
  const c = useCall();
  const clock = useClock(c.phase === 'active' ? c.startedAt : null);
  useRingtone(c.phase === 'ringing');
  useEffect(() => { if (!c.error) return; const t = window.setTimeout(dismissCallNotice, 7000); return () => window.clearTimeout(t); }, [c.error]);
  const initials = c.peerName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const notice = c.error || c.ended;
  const remoteRef = useRef<HTMLVideoElement>(null);
  const mini = useDraggable();
  const [canFlip, setCanFlip] = useState(false);
  useEffect(() => {
    if (!c.video || c.phase === 'idle') return;
    navigator.mediaDevices?.enumerateDevices?.().then((d) => setCanFlip(d.filter((x) => x.kind === 'videoinput').length > 1 || /Android|iPhone|iPad/.test(navigator.userAgent))).catch(() => {});
  }, [c.video, c.phase]);
  const showRemoteVideo = c.video || c.remoteSharing;
  const canPip = showRemoteVideo && typeof document !== 'undefined' && document.pictureInPictureEnabled && !!c.remote;
  const rot = c.rotation ? ` rot-${c.rotation}` : '';
  const fit = c.remoteSharing ? ' is-screen' : '';
  const live = c.phase === 'calling' || c.phase === 'connecting' || c.phase === 'active';

  const controls = (
    <div className="call-controls">
      <button className={`call-btn ${c.muted ? 'is-on' : ''}`} onClick={toggleMute} aria-pressed={c.muted} aria-label={c.muted ? 'Réactiver le micro' : 'Couper le micro'}>{c.muted ? <I.micOff size={20} /> : <I.mic size={20} />}</button>
      {c.video && <button className={`call-btn ${c.camOff ? 'is-on' : ''}`} onClick={toggleCamera} aria-pressed={c.camOff} aria-label={c.camOff ? 'Réactiver la caméra' : 'Couper la caméra'}>{c.camOff ? <I.videoOff size={20} /> : <I.video size={20} />}</button>}
      {c.video && canFlip && !c.sharing && <button className="call-btn" onClick={flipCamera} aria-label="Changer de caméra (avant ou arrière)"><I.refresh size={20} /></button>}
      {c.phase === 'active' && shareSupported() && <button className={`call-btn ${c.sharing ? 'is-on' : ''}`} onClick={c.sharing ? stopShare : startShare} aria-pressed={c.sharing} aria-label={c.sharing ? 'Arrêter le partage d’écran' : 'Partager mon écran'}><I.screen size={20} /></button>}
      {showRemoteVideo && !c.minimized && <button className="call-btn" onClick={rotateView} aria-label="Pivoter l’image reçue d’un quart de tour"><I.rotate size={20} /></button>}
      {canPip && !c.minimized && <button className="call-btn" onClick={() => { const v = remoteRef.current; if (v) void (document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => {}); }} aria-label="Fenêtre flottante hors de la page"><I.expand size={20} /></button>}
      <button className="call-btn" onClick={toggleMinimize} aria-pressed={c.minimized} aria-label={c.minimized ? 'Agrandir l’appel' : 'Réduire l’appel'}>{c.minimized ? <I.maximize size={20} /> : <I.minimize size={20} />}</button>
      <button className="call-btn call-decline" onClick={hangup} aria-label="Raccrocher"><I.phoneOff size={20} /></button>
    </div>
  );

  return (
    <>
      {notice && c.phase === 'idle' && (
        <div className="call-notice" role="status">
          <span>{notice}</span>
          <button className="btn btn-ghost btn-sm" onClick={dismissCallNotice} aria-label="Fermer le message">Fermer</button>
        </div>
      )}

      {c.phase === 'ringing' && (
        <div className="call-incoming" role="alertdialog" aria-labelledby="call-in-title" aria-describedby="call-in-desc">
          <span className="avatar call-avatar pulse" aria-hidden="true">{initials}</span>
          <div className="grow">
            <strong id="call-in-title">{c.peerName}</strong>
            <div id="call-in-desc" className="small muted">Appel {c.video ? 'vidéo' : 'vocal'} entrant</div>
          </div>
          <button className="call-btn call-decline" onClick={declineCall} aria-label={`Refuser l’appel de ${c.peerName}`}><I.phoneOff size={20} /></button>
          <button className="call-btn call-accept" onClick={acceptCall} aria-label={`Répondre à ${c.peerName}`} autoFocus>{c.video ? <I.video size={20} /> : <I.phone size={20} />}</button>
        </div>
      )}

      {live && (
        <section ref={c.minimized ? mini.ref : undefined} {...(c.minimized ? mini.handlers : {})}
          className={`call-panel ${showRemoteVideo ? 'is-video' : ''}${fit} ${c.minimized ? 'is-mini' : ''}`} role="dialog" aria-label={`Appel avec ${c.peerName}`}>
          {showRemoteVideo ? <div className="call-stage"><Stream videoRef={remoteRef} stream={c.remote} className={`call-remote${rot}${fit}`} label={c.remoteSharing ? `Écran partagé par ${c.peerName}` : `Vidéo de ${c.peerName}`} /></div> : <Stream stream={c.remote} className="sr-only" />}
          {(!showRemoteVideo || !c.remote) && (
            <div className="call-center">
              <span className="avatar call-avatar big" aria-hidden="true">{initials}</span>
              <strong>{c.peerName}</strong>
            </div>
          )}
          <div className="call-status" role="status" aria-live="polite">
            {c.phase === 'calling' ? 'Appel en cours…' : c.phase === 'connecting' ? 'Connexion…' : clock}
            {c.sharing && <span className="call-sharing"> · Vous partagez votre écran</span>}
            {c.remoteSharing && <span className="call-sharing"> · {c.peerName} partage son écran</span>}
          </div>
          {c.video && c.local && !c.minimized && !c.sharing && <Stream stream={c.local} muted className={`call-self ${c.camOff ? 'is-off' : ''} ${c.facing === 'environment' ? 'is-back' : ''}`} label="Votre caméra" />}
          {controls}
        </section>
      )}
    </>
  );
}
