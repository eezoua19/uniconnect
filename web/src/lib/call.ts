import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getSocket, onSocket } from './socket';
import { openSlides, pickScreen, shareSupported, type Slides } from './imageShare';

/**
 * Appels voix / vidéo 1 à 1 (WebRTC). Le serveur ne relaie que la signalisation par Socket.IO ; le son et l'image vont de poste à poste.
 * Une seule instance d'appel à la fois. L'état est exposé par `useCall()`.
 */
export type CallPhase = 'idle' | 'calling' | 'ringing' | 'connecting' | 'active';
export type ShareKind = 'screen' | 'image';
export interface CallState {
  phase: CallPhase; id: string | null; conversationId: number | null; peerName: string; video: boolean;
  muted: boolean; camOff: boolean; startedAt: number | null; error: string; ended: string; relay: boolean;
  local: MediaStream | null; remote: MediaStream | null;
  sharing: boolean;          // je partage mon écran
  remoteSharing: boolean;    // l'autre partage son écran
  shareKind: ShareKind; remoteShareKind: ShareKind;   // écran, ou images choisies (téléphones qui ne savent pas partager l'écran)
  shared: MediaStream | null; shareIndex: number; shareCount: number;   // aperçu et position dans les images montrées
  minimized: boolean;        // fenêtre réduite
  rotation: 0 | 90 | 180 | 270;   // pivotement de l'image reçue
  facing: 'user' | 'environment'; // caméra avant ou arrière
}
const IDLE: CallState = { phase: 'idle', id: null, conversationId: null, peerName: '', video: false, muted: false, camOff: false, startedAt: null, error: '', ended: '', relay: false, local: null, remote: null, sharing: false, remoteSharing: false, shareKind: 'screen', remoteShareKind: 'screen', shared: null, shareIndex: 0, shareCount: 0, minimized: false, rotation: 0, facing: 'user' };
let state: CallState = IDLE;
const subs = new Set<() => void>();
const set = (patch: Partial<CallState>) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };
export const getCall = () => state;
export function useCall() { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getCall, getCall); }

let pc: RTCPeerConnection | null = null;
let iceServers: RTCIceServer[] | null = null;
let pendingIce: RTCIceCandidateInit[] = [];
let wired = false;
let endedTimer: number | undefined;
let screen: MediaStream | null = null;

const REASONS: Record<string, string> = {
  declined: 'Appel refusé', cancelled: 'Appel annulé', missed: 'Pas de réponse', dropped: 'Connexion perdue', ended: '',
  taken: 'Appel pris sur un autre appareil',
};

export function callsSupported() {
  return typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** Retire la notification « Appel de … » de cet appareil une fois l'appel pris, refusé ou terminé. */
function closeCallNotification(id: string | null) {
  if (!id || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistration().then((r) => r?.getNotifications({ tag: `call-${id}` })).then((l) => l?.forEach((n) => n.close())).catch(() => {});
}

function cleanup(reason = '') {
  closeCallNotification(state.id);
  window.clearTimeout(endedTimer);
  pc?.close(); pc = null; pendingIce = [];
  screen?.getTracks().forEach((t) => t.stop()); screen = null; dropSlides();
  state.local?.getTracks().forEach((t) => t.stop());
  state = { ...IDLE, ended: reason };
  subs.forEach((f) => f());
  if (reason) endedTimer = window.setTimeout(() => { if (state.phase === 'idle') set({ ended: '' }); }, 4000);
}

function errorText(e: any) {
  const n = e?.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Autorisez le micro (et la caméra pour la vidéo) dans votre navigateur, puis réessayez.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Aucun micro ou aucune caméra détecté sur cet appareil.';
  if (n === 'NotReadableError') return 'Le micro ou la caméra est utilisé par une autre application.';
  return e?.message || 'Impossible de démarrer l’appel.';
}

async function media(video: boolean) {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false });
}

async function makePeer(caller: boolean): Promise<RTCPeerConnection> {
  if (!iceServers) {
    try { const c = await api.get('/chat/call-config'); iceServers = c.iceServers ?? []; set({ relay: !!c.relay }); } catch { iceServers = []; }
  }
  const p = new RTCPeerConnection({ iceServers: iceServers ?? [] });
  const remote = new MediaStream();
  // e.track (et non e.streams) : la voie vidéo réservée pour le partage d'écran n'est rattachée à aucun flux
  p.ontrack = (e) => { if (!remote.getTracks().includes(e.track)) remote.addTrack(e.track); set({ remote: new MediaStream(remote.getTracks()) }); };
  p.onicecandidate = (e) => { if (e.candidate && state.id) getSocket()?.emit('call:signal', { id: state.id, data: { ice: e.candidate.toJSON() } }); };
  p.onconnectionstatechange = () => {
    if (p !== pc) return;
    if (p.connectionState === 'connected') set({ phase: 'active', startedAt: state.startedAt ?? Date.now() });
    if (p.connectionState === 'failed') { hangup(); set({ ended: 'La connexion n’a pas pu s’établir (réseau ou pare-feu). Un serveur relais (TURN) est peut-être nécessaire.' }); }
  };
  state.local?.getTracks().forEach((t) => p.addTrack(t, state.local!));
  // Appel vocal : on réserve quand même une voie vidéo (vide) pour pouvoir partager l'écran plus tard sans renégocier.
  // Seul l'appelant la crée : l'autre reprend celle de l'offre (sinon son partage partirait sur une voie jamais négociée)
  if (caller && !state.local?.getVideoTracks().length) p.addTransceiver('video', { direction: 'sendrecv' });
  return p;
}

function wire() {
  if (wired) return; wired = true;
  onSocket('call:incoming', (c) => {
    const sock = getSocket();
    if (state.id === c.id) return;   // même appel annoncé deux fois (reconnexion) : ne surtout pas le refuser
    if (state.phase !== 'idle') { sock?.emit('call:answer', { id: c.id, accept: false }); return; }   // déjà en appel
    set({ phase: 'ringing', id: c.id, conversationId: c.conversationId, peerName: c.from.name, video: !!c.video, ended: '', error: '' });
  });
  onSocket('call:taken', (c) => { if (state.id === c.id && state.phase === 'ringing') cleanup(REASONS.taken); });
  onSocket('call:accepted', async (c) => {
    if (state.id !== c.id || state.phase !== 'calling') return;
    set({ phase: 'connecting' });
    try {
      pc = await makePeer(true);
      const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      getSocket()?.emit('call:signal', { id: c.id, data: { sdp: pc.localDescription } });
    } catch (e) { hangup(); set({ ended: errorText(e) }); }
  });
  onSocket('call:signal', async (m) => {
    if (m.id !== state.id) return;
    try {
      if (typeof m.data?.share === 'boolean') { set({ remoteSharing: m.data.share, remoteShareKind: m.data.kind === 'image' ? 'image' : 'screen' }); return; }
      if (m.data?.sdp) {
        if (!pc) pc = await makePeer(false);
        await pc.setRemoteDescription(m.data.sdp);
        for (const t of pc.getTransceivers()) if (t.receiver.track.kind === 'video' && t.direction === 'recvonly') t.direction = 'sendrecv';
        for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (m.data.sdp.type === 'offer') {
          const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
          getSocket()?.emit('call:signal', { id: m.id, data: { sdp: pc.localDescription } });
        }
      } else if (m.data?.ice) {
        if (pc?.remoteDescription) await pc.addIceCandidate(m.data.ice).catch(() => {}); else pendingIce.push(m.data.ice);
      }
    } catch (e) { hangup(); set({ ended: errorText(e) }); }
  });
  onSocket('call:ended', (c) => { if (c.id === state.id) cleanup(REASONS[c.reason] ?? ''); });
  // Application ouverte depuis la notification « Appel de … » : récupère l'appel qui sonne déjà
  const askPending = () => { getSocket()?.emit('call:pending'); };
  onSocket('connect', askPending);
  if (getSocket()?.connected) askPending();
}
wire();

export async function startCall(conversationId: number, peerName: string, video: boolean) {
  if (state.phase !== 'idle') return;
  if (!callsSupported()) { set({ error: 'Votre navigateur ne permet pas les appels (ou la page n’est pas en HTTPS).' }); return; }
  const sock = getSocket();
  if (!sock?.connected) { set({ error: 'Connexion temps réel indisponible : réessayez dans un instant.' }); return; }
  set({ ...IDLE, phase: 'calling', conversationId, peerName, video, error: '' });
  try {
    const local = await media(video);
    set({ local });
    sock.emit('call:invite', { conversationId, video }, (r: any) => {
      if (r?.error) { cleanup(); set({ error: r.error }); return; }
      if (state.phase === 'calling') set({ id: r.id });
      else sock.emit('call:end', { id: r.id });   // annulé avant la réponse du serveur
    });
  } catch (e) { cleanup(); set({ error: errorText(e) }); }
}

export async function acceptCall() {
  if (state.phase !== 'ringing' || !state.id) return;
  const id = state.id;
  try {
    const local = await media(state.video);
    set({ local, phase: 'connecting' });
    pc = await makePeer(false);
    getSocket()?.emit('call:answer', { id, accept: true });
    closeCallNotification(id);
  } catch (e) { getSocket()?.emit('call:answer', { id, accept: false }); cleanup(); set({ error: errorText(e) }); }
}

export function declineCall() { if (state.id) getSocket()?.emit('call:answer', { id: state.id, accept: false }); cleanup(); }
export function hangup() { if (state.id) getSocket()?.emit('call:end', { id: state.id }); cleanup(); }
export function dismissCallNotice() { set({ error: '', ended: '' }); }
export function toggleMute() {
  const m = !state.muted; state.local?.getAudioTracks().forEach((t) => { t.enabled = !m; }); set({ muted: m });
}
export function toggleCamera() {
  const off = !state.camOff; state.local?.getVideoTracks().forEach((t) => { t.enabled = !off; }); set({ camOff: off });
}

// ── Fenêtre, pivotement, caméra, partage d'écran ──
export const toggleMinimize = () => set({ minimized: !state.minimized });
export const rotateView = () => set({ rotation: (((state.rotation + 90) % 360) as CallState['rotation']) });

const videoSender = () => pc?.getTransceivers().find((t) => t.receiver.track.kind === 'video')?.sender ?? null;
const signal = (data: unknown) => { if (state.id) getSocket()?.emit('call:signal', { id: state.id, data }); };

/** Bascule entre caméra avant et arrière (téléphone) ; sur un ordinateur à deux caméras, passe de l'une à l'autre. */
export async function flipCamera() {
  if (!state.video || state.sharing || !state.local) return;
  await swapCamera(state.facing === 'user' ? 'environment' : 'user');
}

/** Rouvre la caméra choisie et la substitue à l'ancienne piste, sans renégocier l'appel. */
async function swapCamera(next: 'user' | 'environment') {
  if (!state.local) return;
  try {
    let s: MediaStream;
    try { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: next }, width: { ideal: 1280 }, height: { ideal: 720 } } }); }
    catch { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next, width: { ideal: 1280 }, height: { ideal: 720 } } }); }
    const t = s.getVideoTracks()[0];
    if (!state.local) { t.stop(); return; }   // appel terminé pendant l'ouverture : ne pas laisser la caméra allumée
    t.enabled = !state.camOff;
    const old = state.local.getVideoTracks()[0];
    if (!state.sharing) await videoSender()?.replaceTrack(t);   // un partage lancé entre-temps garde la voie vidéo
    if (old) { old.stop(); state.local.removeTrack(old); }
    state.local.addTrack(t);
    set({ facing: next, local: new MediaStream(state.local.getTracks()) });
  } catch { if (state.local) set({ error: 'La caméra n’a pas pu être ouverte sur cet appareil.' }); }
}

/**
 * Retour dans l'application après un passage en arrière-plan : le système coupe souvent la caméra d'un site qui n'est plus affiché.
 * Si la piste vidéo est arrêtée ou muette, on rouvre la caméra automatiquement (sauf si la personne l'avait coupée ou partage son écran).
 */
let resuming = false;
export async function resumeCamera() {
  if (resuming) return;
  resuming = true;
  try {
    await new Promise((r) => setTimeout(r, 800));   // le système rétablit parfois la piste tout seul
    if (state.phase !== 'active' || !state.video || state.camOff || state.sharing || !state.local) return;
    const t = state.local.getVideoTracks()[0];
    if (t && t.readyState === 'live' && !t.muted) return;
    await swapCamera(state.facing);
  } finally { resuming = false; }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void resumeCamera(); });
  window.addEventListener('pageshow', () => { void resumeCamera(); });
}

/** Réglages d'envoi : netteté du texte d'abord pendant un partage, fluidité d'abord pour la caméra. */
async function tuneSender(sender: RTCRtpSender, sharing: boolean) {
  const params = sender.getParameters();
  if (!params.encodings?.length) return;
  const e = params.encodings[0];
  if (sharing) { e.maxBitrate = 4_000_000; e.maxFramerate = 30; e.scaleResolutionDownBy = 1; }
  else { delete e.maxBitrate; delete e.maxFramerate; }
  (params as any).degradationPreference = sharing ? 'maintain-resolution' : 'balanced';
  await sender.setParameters(params).catch(() => {});
}

async function beginShare(stream: MediaStream, kind: ShareKind) {
  const sender = videoSender();
  const track = stream.getVideoTracks()[0];
  const abort = () => { stream.getTracks().forEach((t) => t.stop()); return false; };
  if (state.phase !== 'active' || state.sharing || !sender || !track) return abort();   // appel terminé pendant le choix
  try { track.contentHint = 'detail'; } catch { /* non pris en charge */ }
  try { await sender.replaceTrack(track); await tuneSender(sender, true); }
  catch { set({ error: 'Le partage n’a pas pu démarrer.' }); return abort(); }
  screen = stream;
  track.onended = () => { void stopShare(); };   // bouton « Arrêter le partage » du navigateur
  set({ sharing: true, shareKind: kind, shared: stream, error: '' });
  signal({ share: true, kind });
  return true;
}

/**
 * Partage d'écran net : image envoyée en haute définition (jusqu'à 1080p), priorité à la netteté du texte plutôt qu'à la fluidité
 * (contentHint « detail » + résolution maintenue), débit relevé. L'autre personne l'affiche en entier, sans recadrage.
 */
export async function startShare() {
  if (state.phase !== 'active' || state.sharing || !shareSupported()) return;
  let stream: MediaStream;
  try {
    stream = await pickScreen();
  } catch (e: any) {
    if (e?.name !== 'NotAllowedError') set({ error: 'Le partage d’écran n’a pas pu démarrer.' });
    return;
  }
  await beginShare(stream, 'screen');
}

// ── Montrer des images (captures, photos de cours) ──
let slides: Slides | null = null;
function dropSlides() { slides?.stop(); slides = null; }

export async function startImageShare(files: File[]) {
  if (state.phase !== 'active' || state.sharing) return;
  let s: Slides | null;
  try { s = await openSlides(files); } catch { set({ error: 'Ce document n’a pas pu être ouvert.' }); return; }
  if (!s) return;
  if (await beginShare(s.stream, 'image')) { slides = s; set({ shareIndex: 0, shareCount: s.count }); } else s.stop();
}
export async function stepImage(delta: number) {
  if (!slides || state.shareKind !== 'image') return;
  const next = state.shareIndex + delta;
  if (next < 0 || next >= slides.count) return;
  try { await slides.show(next); set({ shareIndex: next }); } catch { set({ error: 'Cette page n’a pas pu être ouverte.' }); }
}
/** Pointeur laser sur la page montrée (coordonnées de 0 à 1) ; sans argument, le retire. */
export const slideLaser = (x?: number, y?: number) => slides?.laser(x, y);
export const slideAspect = () => slides?.aspect() ?? 1;

export async function stopShare() {
  if (!state.sharing) return;
  const cam = state.local?.getVideoTracks()[0] ?? null;
  screen?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); screen = null; dropSlides();
  const sender = videoSender();
  try { if (sender) { await sender.replaceTrack(cam); await tuneSender(sender, false); } } catch { /* appel terminé entre-temps */ }
  if (state.phase === 'idle') return;
  set({ sharing: false, shared: null, shareCount: 0, shareIndex: 0 });
  signal({ share: false });
  if (cam && cam.readyState === 'ended') void resumeCamera();   // caméra coupée par le système pendant le partage
}
