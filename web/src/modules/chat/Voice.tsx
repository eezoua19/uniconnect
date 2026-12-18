import { useEffect, useRef, useState } from 'react';
import { I } from '../../components/icons';
import { fileUrl } from '../../lib/api';
import { VOICE_MAX_SECONDS, fmtClock, voiceExt, voiceFileName, voiceSeconds } from './chatUtils';

// Formats essayés dans l'ordre : Chrome/Edge/Firefox enregistrent en WebM ou Ogg, Safari en MP4
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export const voiceSupported = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

interface Rec { mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; t0: number; timer: number; send: boolean; mime: string }

/** Enregistre la voix avec le micro de l'appareil ; `onDone` reçoit le fichier prêt à être téléversé. */
export function useVoiceRecorder(onDone: (file: File) => void, onError: (message: string) => void) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<Rec | null>(null);
  const cb = useRef({ onDone, onError });
  cb.current = { onDone, onError };   // toujours la version du dernier affichage (réponse en cours, etc.)

  function release(r: Rec) {
    window.clearInterval(r.timer);
    r.stream.getTracks().forEach((t) => t.stop());   // éteint le voyant du micro
    if (rec.current === r) rec.current = null;
    setRecording(false); setSeconds(0);
  }

  async function start() {
    if (rec.current) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      cb.current.onError(denied ? 'Accès au micro refusé : autorisez-le dans les réglages du navigateur.' : 'Aucun micro détecté sur cet appareil.');
      return;
    }
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t));
    let mr: MediaRecorder;
    try { mr = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream); }
    catch { stream.getTracks().forEach((t) => t.stop()); cb.current.onError('Ce navigateur ne sait pas enregistrer la voix.'); return; }
    const r: Rec = { mr, stream, chunks: [], t0: Date.now(), timer: 0, send: false, mime: mr.mimeType || type || 'audio/webm' };
    mr.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
    mr.onstop = () => {
      const secs = (Date.now() - r.t0) / 1000;
      release(r);
      if (!r.send) return;
      if (secs < 1) { cb.current.onError('Message vocal trop court : maintenez la parole au moins une seconde.'); return; }
      const blob = new Blob(r.chunks, { type: r.mime });
      cb.current.onDone(new File([blob], voiceFileName(secs, voiceExt(r.mime)), { type: r.mime.split(';')[0] }));
    };
    r.timer = window.setInterval(() => {
      const s = (Date.now() - r.t0) / 1000;
      setSeconds(Math.floor(s));
      if (s >= VOICE_MAX_SECONDS) stop(true);
    }, 250);
    rec.current = r;
    mr.start();
    setRecording(true);
  }

  function stop(send: boolean) {
    const r = rec.current;
    if (!r) return;
    r.send = send;
    if (r.mr.state !== 'inactive') r.mr.stop(); else release(r);
  }

  // Quitter la discussion pendant l'enregistrement : on coupe le micro sans rien envoyer
  useEffect(() => () => {
    const r = rec.current;
    if (!r) return;
    r.send = false;
    try { if (r.mr.state !== 'inactive') r.mr.stop(); } catch { /* déjà arrêté */ }
    window.clearInterval(r.timer);
    r.stream.getTracks().forEach((t) => t.stop());
  }, []);

  return { recording, seconds, start, stop };
}

let playing: HTMLAudioElement | null = null;   // un seul message vocal à la fois

/** Lecteur d'un message vocal : lecture/pause, barre de position, durée. */
export function VoicePlayer({ fileId, name }: { fileId: number; name?: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const known = voiceSeconds(name);
  const [on, setOn] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(known ?? 0);
  const [failed, setFailed] = useState(false);
  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) { setFailed(false); a.play().catch(() => setFailed(true)); } else a.pause();
  };
  return (
    <div className="voice">
      <audio
        ref={ref} src={fileUrl(fileId, true)} preload="none"
        onPlay={(e) => { if (playing && playing !== e.currentTarget) playing.pause(); playing = e.currentTarget; setOn(true); }}
        onPause={() => setOn(false)}
        onEnded={() => { setOn(false); setT(0); }}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (!known && Number.isFinite(d) && d > 0) setDur(d); }}
        onError={() => setFailed(true)}
      />
      <button type="button" className="voice-btn" aria-label={on ? 'Mettre en pause le message vocal' : 'Écouter le message vocal'} onClick={toggle}>{on ? <I.pause size={16} /> : <I.play size={16} />}</button>
      <input
        type="range" className="voice-bar" min={0} max={dur || 1} step={0.1} value={Math.min(t, dur || 1)}
        aria-label="Position dans le message vocal" aria-valuetext={`${fmtClock(t)} sur ${fmtClock(dur)}`}
        onChange={(e) => { const a = ref.current; if (a) { a.currentTime = Number(e.target.value); setT(a.currentTime); } }}
      />
      <span className="voice-time">{failed ? 'Lecture impossible' : fmtClock(on || t > 0 ? t : dur)}</span>
    </div>
  );
}
