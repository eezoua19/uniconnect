import { useEffect, useRef, useState } from 'react';
import { acceptCall, declineCall, dismissCallNotice, flipCamera, hangup, rotateView, slideAspect, slideLaser, startImageShare, startShare, stepImage, stopShare, toggleCamera, toggleMinimize, toggleMute, useCall } from '../../lib/call';
import { imageShareSupported, shareSupported } from '../../lib/imageShare';
import { LaserPad } from './LaserPad';
import { I } from '../../components/icons';
import { playRingback, playRingtone } from '../../lib/ringtone';

/** Sonnerie choisie par la personne (voir Profil › Notifications), tant qu'un appel entrant attend une réponse. Silencieuse si le navigateur refuse l'audio avant tout geste. */
export function useRingtone(on: boolean) {
  useEffect(() => { if (!on) return; return playRingtone(); }, [on]);
}
/** Tonalité entendue par celui qui appelle, tant que l'autre n'a pas répondu. */
export function useRingback(on: boolean) {
  useEffect(() => { if (!on) return; return playRingback(); }, [on]);
}

export function useClock(since: number | null) {
  const [, tick] = useState(0);
  useEffect(() => { if (!since) return; const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, [since]);
  if (!since) return '';
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function Stream({ stream, muted, className, label, videoRef }: { stream: MediaStream | null; muted?: boolean; className?: string; label?: string; videoRef?: React.RefObject<HTMLVideoElement | null> }) {
  const own = useRef<HTMLVideoElement>(null);
  const ref = (videoRef ?? own) as React.RefObject<HTMLVideoElement>;
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream, ref]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={label} />;
}

/**
 * Le son de l'autre personne passe TOUJOURS par un élément audio à part, avec les seules pistes audio. Un élément vidéo qui reçoit
 * aussi une piste vidéo encore vide (voie réservée au partage d'écran) attend une image qui n'arrive pas et ne joue rien : on n'entendait personne.
 */
export function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    el.srcObject = stream && stream.getAudioTracks().length ? new MediaStream(stream.getAudioTracks()) : null;
    const play = () => { void el.play().catch(() => {}); };
    play();
    // si le navigateur a refusé de démarrer le son seul, le prochain geste (toucher, clic, touche) le relance
    window.addEventListener('pointerdown', play, { once: true }); window.addEventListener('keydown', play, { once: true });
    return () => { window.removeEventListener('pointerdown', play); window.removeEventListener('keydown', play); };
  }, [stream]);
  return <audio ref={ref} autoPlay data-testid="call-audio" />;
}

/** Fenêtre réduite déplaçable : reste dans l'écran même quand on pivote le téléphone ou redimensionne la fenêtre. */
export function useDraggable(on: boolean, shape: string) {
  const ref = useRef<HTMLElement>(null);
  const pos = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);
  const apply = () => {
    const el = ref.current; if (!el || !pos.current || !el.classList.contains('is-mini')) return;
    const maxX = Math.max(0, window.innerWidth - el.offsetWidth), maxY = Math.max(0, window.innerHeight - el.offsetHeight);
    pos.current = { x: Math.min(Math.max(0, pos.current.x), maxX), y: Math.min(Math.max(0, pos.current.y), maxY) };
    el.style.left = `${pos.current.x}px`; el.style.top = `${pos.current.y}px`; el.style.right = 'auto'; el.style.bottom = 'auto';
  };
  useEffect(() => {
    window.addEventListener('resize', apply); window.addEventListener('orientationchange', apply);
    return () => { window.removeEventListener('resize', apply); window.removeEventListener('orientationchange', apply); };
  }, []);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (on) apply();   // la fenêtre a changé de forme (pivotée) : la garder dans l'écran
    else { el.style.left = ''; el.style.top = ''; el.style.right = ''; el.style.bottom = ''; }   // agrandie : reprend sa place normale
  }, [on, shape]);
  return {
    ref,
    handlers: {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if ((e.target as HTMLElement).closest('button')) return;
        const r = e.currentTarget.getBoundingClientRect();
        drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (!drag.current || drag.current.id !== e.pointerId) return;
        pos.current = { x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }; apply();
      },
      onPointerUp: () => { drag.current = null; },
      onPointerCancel: () => { drag.current = null; },
    },
  };
}

/** Agrandir l'image reçue pour lire les détails : pincer (téléphone, tablette), molette ou double-clic (ordinateur), puis glisser. */
const NO_ZOOM = { s: 1, x: 0, y: 0 };
export function useZoom(on: boolean, resetKey: string, onTap: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(NO_ZOOM);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const tap = useRef({ t: 0, moved: 0, last: 0 });
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) { setKey(resetKey); setZ(NO_ZOOM); }
  const to = (s: number, x: number, y: number) => {
    const el = ref.current; const k = Math.min(5, Math.max(1, s));
    const mx = ((el?.clientWidth ?? 0) * (k - 1)) / 2, my = ((el?.clientHeight ?? 0) * (k - 1)) / 2;
    return { s: k, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };
  /** Zoom autour d'un point de l'écran : ce qui est sous le doigt ou le curseur y reste. */
  const around = (o: typeof NO_ZOOM, s: number, cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect(); const px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
    const k = Math.min(5, Math.max(1, s)) / o.s;
    return to(o.s * k, px - (px - o.x) * k, py - (py - o.y) * k);
  };
  useEffect(() => {
    const el = ref.current; if (!el || !on) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); setZ((o) => around(o, o.s * Math.exp(-e.deltaY / 400), e.clientX, e.clientY)); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- l'écouteur ne se rattache que quand le zoom s'active ; around() est recréée à chaque rendu
  }, [on]);
  const up = (e: React.PointerEvent) => {
    if (!pts.current.delete(e.pointerId) || pts.current.size || e.type === 'pointercancel') return;
    if (tap.current.moved > 8 || e.timeStamp - tap.current.t > 350) return;
    onTap();
    if (e.timeStamp - tap.current.last < 320) { const { clientX, clientY } = e; setZ((o) => (o.s > 1 ? NO_ZOOM : around(o, 2.5, clientX, clientY))); tap.current.last = 0; } else tap.current.last = e.timeStamp;
  };
  return {
    ref, zoom: z.s,
    cycle: () => setZ((o) => (o.s >= 3 ? NO_ZOOM : to(o.s < 1.9 ? 2 : 3, o.x, o.y))),
    style: z.s > 1 ? { transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})` } : undefined,
    handlers: on ? {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        if (!pts.current.size) tap.current = { ...tap.current, t: e.timeStamp, moved: 0 }; else tap.current.moved = 99;
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        const p = pts.current.get(e.pointerId); if (!p) return;
        const n = { x: e.clientX, y: e.clientY }; const dx = n.x - p.x, dy = n.y - p.y;
        tap.current.moved += Math.hypot(dx, dy);
        const other = [...pts.current].find(([id]) => id !== e.pointerId)?.[1];
        pts.current.set(e.pointerId, n);
        if (other) {
          const ratio = Math.hypot(n.x - other.x, n.y - other.y) / Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
          setZ((o) => { const a = around(o, o.s * ratio, (n.x + other.x) / 2, (n.y + other.y) / 2); return to(a.s, a.x + dx / 2, a.y + dy / 2); });
        } else setZ((o) => (o.s > 1 ? to(o.s, o.x + dx, o.y + dy) : o));
      },
      onPointerUp: up, onPointerCancel: up,
    } : {},
  };
}

/** Plein écran du navigateur (ordinateur, Android, iPad). Sur iPhone l'appel occupe déjà toute la page. */
export function useFullscreen(ref: React.RefObject<HTMLElement | null>) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const f = () => setFull(!!document.fullscreenElement && document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f);
  }, [ref]);
  const exit = () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); };
  return { full, exit, toggle: () => { if (full) exit(); else void ref.current?.requestFullscreen?.().catch(() => {}); } };
}

export function CallLayer() {
  const c = useCall();
  const clock = useClock(c.phase === 'active' ? c.startedAt : null);
  useRingtone(c.phase === 'ringing');
  useRingback(c.phase === 'calling');
  useEffect(() => { if (!c.error) return; const t = window.setTimeout(dismissCallNotice, 7000); return () => window.clearTimeout(t); }, [c.error]);
  const initials = c.peerName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const notice = c.error || c.ended;
  const remoteRef = useRef<HTMLVideoElement>(null);
  const tall = c.rotation === 90 || c.rotation === 270;
  const mini = useDraggable(c.minimized, `${tall}-${c.remoteSharing}-${c.phase}`);
  const screen = useFullscreen(mini.ref);
  const pick = useRef<HTMLInputElement>(null);
  const [clean, setClean] = useState(false);   // un toucher sur l'écran reçu masque les boutons pour tout voir
  const [canFlip, setCanFlip] = useState(false);
  useEffect(() => {
    if (!c.video || c.phase === 'idle') return;
    navigator.mediaDevices?.enumerateDevices?.().then((d) => setCanFlip(d.filter((x) => x.kind === 'videoinput').length > 1 || /Android|iPhone|iPad/.test(navigator.userAgent))).catch(() => {});
  }, [c.video, c.phase]);
  const showRemoteVideo = c.video || c.remoteSharing;
  const canPip = showRemoteVideo && typeof document !== 'undefined' && document.pictureInPictureEnabled && !!c.remote;
  const rot = c.rotation ? ` rot-${c.rotation}` : '';
  const fit = c.remoteSharing ? ' is-screen' : '';
  const zoom = useZoom(showRemoteVideo && !c.minimized, `${c.id}-${c.rotation}-${c.minimized}-${c.remoteSharing}`, () => { if (c.remoteSharing) setClean((v) => !v); });
  const bare = clean && c.remoteSharing && !c.minimized;
  const canShow = !shareSupported() && imageShareSupported();   // téléphone ou tablette : pas de partage d'écran, on présente des documents et des images
  const live = c.phase === 'calling' || c.phase === 'connecting' || c.phase === 'active';

  const controls = (
    <div className="call-controls">
      <button className={`call-btn ${c.muted ? 'is-on' : ''}`} onClick={toggleMute} aria-pressed={c.muted} aria-label={c.muted ? 'Réactiver le micro' : 'Couper le micro'}>{c.muted ? <I.micOff size={20} /> : <I.mic size={20} />}</button>
      {c.video && !(c.minimized && c.sharing) && <button className={`call-btn ${c.camOff ? 'is-on' : ''}`} onClick={toggleCamera} aria-pressed={c.camOff} aria-label={c.camOff ? 'Réactiver la caméra' : 'Couper la caméra'}>{c.camOff ? <I.videoOff size={20} /> : <I.video size={20} />}</button>}
      {c.video && canFlip && !c.sharing && !c.minimized && <button className="call-btn" onClick={flipCamera} aria-label="Changer de caméra (avant ou arrière)"><I.refresh size={20} /></button>}
      {c.sharing && c.shareCount > 1 && !c.minimized && <>
        <button className="call-btn" onClick={() => stepImage(-1)} disabled={c.shareIndex === 0} aria-label="Page précédente"><I.prev size={20} /></button>
        <button className="call-btn" onClick={() => stepImage(1)} disabled={c.shareIndex === c.shareCount - 1} aria-label="Page suivante"><I.next size={20} /></button>
      </>}
      {c.phase === 'active' && (c.sharing || (!c.minimized && shareSupported())) && <button className={`call-btn ${c.sharing ? 'is-on' : ''}`} onClick={c.sharing ? stopShare : startShare} aria-pressed={c.sharing} aria-label={!c.sharing ? 'Partager mon écran' : c.shareKind === 'image' ? 'Arrêter la présentation' : 'Arrêter le partage d’écran'}>{c.sharing && c.shareKind === 'image' ? <I.picture size={20} /> : <I.screen size={20} />}</button>}
      {c.phase === 'active' && !c.sharing && !c.minimized && canShow && <button className="call-btn" onClick={() => pick.current?.click()} title="Un téléphone ou une tablette ne peut pas partager tout l’écran : présente un PDF, une capture ou une photo" aria-label="Présenter un document ou une image"><I.picture size={20} /></button>}
      {(showRemoteVideo || c.minimized) && <button className="call-btn" onClick={rotateView} aria-label={showRemoteVideo ? 'Pivoter l’image reçue d’un quart de tour' : 'Pivoter la fenêtre d’appel'}><I.rotate size={20} /></button>}
      {c.remoteSharing && !c.minimized && <button className={`call-btn ${zoom.zoom > 1 ? 'is-on' : ''}`} onClick={zoom.cycle} aria-label={`Agrandir les détails (zoom actuel × ${zoom.zoom.toFixed(1).replace('.', ',')})`}><I.zoomIn size={20} /></button>}
      {showRemoteVideo && !c.minimized && document.fullscreenEnabled && <button className={`call-btn ${screen.full ? 'is-on' : ''}`} onClick={screen.toggle} aria-pressed={screen.full} aria-label={screen.full ? 'Quitter le plein écran' : 'Plein écran'}><I.fullscreen size={20} /></button>}
      {canPip && !c.minimized && <button className="call-btn" onClick={() => { const v = remoteRef.current; if (v) void (document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => {}); }} aria-label="Fenêtre flottante hors de la page"><I.expand size={20} /></button>}
      <button className="call-btn" onClick={() => { screen.exit(); toggleMinimize(); }} aria-pressed={c.minimized} aria-label={c.minimized ? 'Agrandir l’appel' : 'Réduire l’appel'}>{c.minimized ? <I.maximize size={20} /> : <I.minimize size={20} />}</button>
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
        <section ref={mini.ref} {...(c.minimized ? mini.handlers : {})}
          className={`call-panel ${showRemoteVideo ? 'is-video' : ''}${fit} ${c.minimized ? `is-mini ${tall ? 'is-tall' : ''}` : ''} ${bare ? 'is-bare' : ''}`} role="dialog" aria-label={`Appel avec ${c.peerName}`}>
          {showRemoteVideo ? <div ref={zoom.ref} className="call-stage" {...zoom.handlers}><div className="call-zoom" style={zoom.style}><Stream videoRef={remoteRef} stream={c.remote} muted className={`call-remote${rot}${fit}`} label={!c.remoteSharing ? `Vidéo de ${c.peerName}` : c.remoteShareKind === 'image' ? `Image montrée par ${c.peerName}` : `Écran partagé par ${c.peerName}`} /></div></div> : null}
          <RemoteAudio stream={c.remote} />
          {(!showRemoteVideo || !c.remote) && (
            <div className="call-center">
              <span className="avatar call-avatar big" aria-hidden="true">{initials}</span>
              <strong>{c.peerName}</strong>
            </div>
          )}
          <div className="call-status" role="status" aria-live="polite">
            {c.phase === 'calling' ? 'Appel en cours…' : c.phase === 'connecting' ? 'Connexion…' : clock}
            {c.sharing && <span className="call-sharing"> · {c.shareKind === 'image' ? `Tu présentes${c.shareCount > 1 ? ` (page ${c.shareIndex + 1} sur ${c.shareCount})` : ''}` : 'Tu partages ton écran'}</span>}
            {c.remoteSharing && <span className="call-sharing"> · {c.peerName} {c.remoteShareKind === 'image' ? 'présente un document' : 'partage son écran'}</span>}
            {c.error && <span className="call-error"> · {c.error}</span>}
          </div>
          {c.video && c.local && !c.minimized && !c.sharing && <Stream stream={c.local} muted className={`call-self ${c.camOff ? 'is-off' : ''} ${c.facing === 'environment' ? 'is-back' : ''}`} label="Ta caméra" />}
          {c.sharing && c.shareKind === 'image' && !c.minimized && <LaserPad stream={c.shared} aspect={slideAspect()} onPoint={slideLaser} label="Ce que tu présentes : touche pour montrer un point aux autres" />}
          <input ref={pick} type="file" accept="image/*,application/pdf,.pdf" multiple hidden aria-hidden="true" tabIndex={-1} data-testid="call-images"
            onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void startImageShare(f); }} />
          {controls}
        </section>
      )}
    </>
  );
}
