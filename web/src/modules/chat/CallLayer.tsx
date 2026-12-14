import { useEffect, useRef, useState } from 'react';
import { acceptCall, declineCall, dismissCallNotice, hangup, toggleCamera, toggleMute, useCall } from '../../lib/call';
import { I } from '../../components/icons';

/** Sonnerie douce (WebAudio) tant qu'un appel entrant attend une réponse. Silencieuse si le navigateur refuse l'audio avant un geste de l'utilisateur. */
function useRingtone(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let ctx: AudioContext | null = null; let timer = 0;
    try {
      ctx = new AudioContext();
      const beep = () => {
        if (!ctx) return;
        for (const [at, f] of [[0, 440], [0.28, 520]] as const) {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.frequency.value = f; g.gain.setValueAtTime(0.0001, ctx.currentTime + at); g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.24);
          o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.26);
        }
        navigator.vibrate?.([200, 100, 200]);
      };
      beep(); timer = window.setInterval(beep, 2200);
    } catch { /* pas de son : l'appel reste visible */ }
    return () => { window.clearInterval(timer); ctx?.close().catch(() => {}); navigator.vibrate?.(0); };
  }, [on]);
}

function useClock(since: number | null) {
  const [, tick] = useState(0);
  useEffect(() => { if (!since) return; const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, [since]);
  if (!since) return '';
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function Stream({ stream, muted, className, label }: { stream: MediaStream | null; muted?: boolean; className?: string; label?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={label} />;
}

export function CallLayer() {
  const c = useCall();
  const clock = useClock(c.phase === 'active' ? c.startedAt : null);
  useRingtone(c.phase === 'ringing');
  useEffect(() => { if (!c.error) return; const t = window.setTimeout(dismissCallNotice, 7000); return () => window.clearTimeout(t); }, [c.error]);
  const initials = c.peerName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const notice = c.error || c.ended;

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

      {(c.phase === 'calling' || c.phase === 'connecting' || c.phase === 'active') && (
        <section className={`call-panel ${c.video ? 'is-video' : ''}`} role="dialog" aria-label={`Appel avec ${c.peerName}`}>
          {c.video && <Stream stream={c.remote} className="call-remote" label={`Vidéo de ${c.peerName}`} />}
          {!c.video && <Stream stream={c.remote} className="sr-only" />}
          {(!c.video || !c.remote) && (
            <div className="call-center">
              <span className="avatar call-avatar big" aria-hidden="true">{initials}</span>
              <strong>{c.peerName}</strong>
            </div>
          )}
          <div className="call-status" role="status" aria-live="polite">
            {c.phase === 'calling' ? 'Appel en cours…' : c.phase === 'connecting' ? 'Connexion…' : clock}
          </div>
          {c.video && c.local && <Stream stream={c.local} muted className={`call-self ${c.camOff ? 'is-off' : ''}`} label="Votre caméra" />}
          <div className="call-controls">
            <button className={`call-btn ${c.muted ? 'is-on' : ''}`} onClick={toggleMute} aria-pressed={c.muted} aria-label={c.muted ? 'Réactiver le micro' : 'Couper le micro'}>{c.muted ? <I.micOff size={20} /> : <I.mic size={20} />}</button>
            {c.video && <button className={`call-btn ${c.camOff ? 'is-on' : ''}`} onClick={toggleCamera} aria-pressed={c.camOff} aria-label={c.camOff ? 'Réactiver la caméra' : 'Couper la caméra'}>{c.camOff ? <I.videoOff size={20} /> : <I.video size={20} />}</button>}
            <button className="call-btn call-decline" onClick={hangup} aria-label="Raccrocher"><I.phoneOff size={20} /></button>
          </div>
        </section>
      )}
    </>
  );
}
