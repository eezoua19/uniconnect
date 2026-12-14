import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getSocket, onSocket } from './socket';

/**
 * Appels voix / vidéo 1 à 1 (WebRTC). Le serveur ne relaie que la signalisation par Socket.IO ; le son et l'image vont de poste à poste.
 * Une seule instance d'appel à la fois. L'état est exposé par `useCall()`.
 */
export type CallPhase = 'idle' | 'calling' | 'ringing' | 'connecting' | 'active';
export interface CallState {
  phase: CallPhase; id: string | null; conversationId: number | null; peerName: string; video: boolean;
  muted: boolean; camOff: boolean; startedAt: number | null; error: string; ended: string; relay: boolean;
  local: MediaStream | null; remote: MediaStream | null;
}
const IDLE: CallState = { phase: 'idle', id: null, conversationId: null, peerName: '', video: false, muted: false, camOff: false, startedAt: null, error: '', ended: '', relay: false, local: null, remote: null };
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

const REASONS: Record<string, string> = {
  declined: 'Appel refusé', cancelled: 'Appel annulé', missed: 'Pas de réponse', dropped: 'Connexion perdue', ended: '',
  taken: 'Appel pris sur un autre appareil',
};

export function callsSupported() {
  return typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

function cleanup(reason = '') {
  window.clearTimeout(endedTimer);
  pc?.close(); pc = null; pendingIce = [];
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
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } : false });
}

async function makePeer(): Promise<RTCPeerConnection> {
  if (!iceServers) {
    try { const c = await api.get('/chat/call-config'); iceServers = c.iceServers ?? []; set({ relay: !!c.relay }); } catch { iceServers = []; }
  }
  const p = new RTCPeerConnection({ iceServers: iceServers ?? [] });
  const remote = new MediaStream();
  p.ontrack = (e) => { e.streams[0]?.getTracks().forEach((t) => { if (!remote.getTracks().includes(t)) remote.addTrack(t); }); set({ remote: new MediaStream(remote.getTracks()) }); };
  p.onicecandidate = (e) => { if (e.candidate && state.id) getSocket()?.emit('call:signal', { id: state.id, data: { ice: e.candidate.toJSON() } }); };
  p.onconnectionstatechange = () => {
    if (p !== pc) return;
    if (p.connectionState === 'connected') set({ phase: 'active', startedAt: state.startedAt ?? Date.now() });
    if (p.connectionState === 'failed') { hangup(); set({ ended: 'La connexion n’a pas pu s’établir (réseau ou pare-feu). Un serveur relais (TURN) est peut-être nécessaire.' }); }
  };
  state.local?.getTracks().forEach((t) => p.addTrack(t, state.local!));
  return p;
}

function wire() {
  if (wired) return; wired = true;
  onSocket('call:incoming', (c) => {
    const sock = getSocket();
    if (state.phase !== 'idle') { sock?.emit('call:answer', { id: c.id, accept: false }); return; }   // déjà en appel
    set({ phase: 'ringing', id: c.id, conversationId: c.conversationId, peerName: c.from.name, video: !!c.video, ended: '', error: '' });
  });
  onSocket('call:taken', (c) => { if (state.id === c.id && state.phase === 'ringing') cleanup(REASONS.taken); });
  onSocket('call:accepted', async (c) => {
    if (state.id !== c.id || state.phase !== 'calling') return;
    set({ phase: 'connecting' });
    try {
      pc = await makePeer();
      const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      getSocket()?.emit('call:signal', { id: c.id, data: { sdp: pc.localDescription } });
    } catch (e) { hangup(); set({ ended: errorText(e) }); }
  });
  onSocket('call:signal', async (m) => {
    if (m.id !== state.id) return;
    try {
      if (m.data?.sdp) {
        if (!pc) pc = await makePeer();
        await pc.setRemoteDescription(m.data.sdp);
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
    pc = await makePeer();
    getSocket()?.emit('call:answer', { id, accept: true });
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
