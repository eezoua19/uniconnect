import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getSocket, onSocket } from './socket';
import { getCall } from './call';

/**
 * Appels de groupe (6 personnes au plus). Chaque participant est relié directement à chacun des autres ; le serveur ne fait que les mettre
 * en relation. L'arrivant propose la connexion à ceux qui sont déjà là : deux propositions ne peuvent pas se croiser.
 */
export interface Peer { id: number; name: string; stream: MediaStream | null; muted: boolean; cam: boolean; status: 'connecting' | 'connected' | 'failed' }
export interface Room { conversationId: number; id: string; video: boolean; startedAt: number; members: { id: number; name: string }[] }
export interface Ring extends Room { title: string; from: string }
export interface GroupCallState {
  phase: 'idle' | 'joining' | 'active'; conversationId: number | null; title: string; startedAt: number | null;
  muted: boolean; cam: boolean; facing: 'user' | 'environment'; minimized: boolean; error: string;
  local: MediaStream | null; peers: Peer[]; ring: Ring | null; rooms: Record<number, Room>;
}
const IDLE = { phase: 'idle' as const, conversationId: null, title: '', startedAt: null, muted: false, cam: false, facing: 'user' as const, minimized: false, local: null, peers: [] as Peer[] };
let state: GroupCallState = { ...IDLE, error: '', ring: null, rooms: {} };
const subs = new Set<() => void>();
const set = (p: Partial<GroupCallState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
const get = () => state;
export function useGroupCall() { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, get, get); }

const RING_MS = 45_000, MAX_RETRY = 2;
const CAMERA = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 24 } };   // l'image part autant de fois qu'il y a de participants
interface Link { pc: RTCPeerConnection; offerer: boolean; remote: MediaStream; ice: RTCIceCandidateInit[]; queue: Promise<void>; retries: number }
const links = new Map<number, Link>();
let iceServers: RTCIceServer[] | null = null;
let ringTimer: number | undefined, myId = 0;
export const setGroupCallUser = (id: number) => { myId = id; };

const audioTrack = () => state.local?.getAudioTracks()[0] ?? null;
const videoTrack = () => state.local?.getVideoTracks()[0] ?? null;
const signal = (to: number, data: unknown) => getSocket()?.emit('gcall:signal', { conversationId: state.conversationId, to, data });
const media = () => ({ muted: state.muted, cam: state.cam });
const tellAll = () => { for (const id of links.keys()) signal(id, { media: media() }); };
const patchPeer = (id: number, p: Partial<Peer>) => set({ peers: state.peers.map((x) => (x.id === id ? { ...x, ...p } : x)) });

function closeLinks() { for (const l of links.values()) l.pc.close(); links.clear(); }
function cleanup(error = '') {
  closeLinks();
  state.local?.getTracks().forEach((t) => t.stop());
  set({ ...IDLE, error });
}
function stopRing() {
  window.clearTimeout(ringTimer);
  const id = state.ring?.id;
  if (id && 'serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r?.getNotifications({ tag: `call-${id}` })).then((l) => l?.forEach((n) => n.close())).catch(() => {});
  if (state.ring) set({ ring: null });
}

function open(id: number, name: string, offerer: boolean): Link {
  const pc = new RTCPeerConnection({ iceServers: iceServers ?? [] });
  const l: Link = { pc, offerer, remote: new MediaStream(), ice: [], queue: Promise.resolve(), retries: 0 };
  links.set(id, l);
  set({ peers: [...state.peers.filter((p) => p.id !== id), { id, name, stream: null, muted: false, cam: false, status: 'connecting' }] });
  pc.ontrack = (e) => { if (!l.remote.getTracks().includes(e.track)) l.remote.addTrack(e.track); patchPeer(id, { stream: new MediaStream(l.remote.getTracks()) }); };
  pc.onicecandidate = (e) => { if (e.candidate) signal(id, { ice: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    if (links.get(id) !== l) return;
    if (pc.connectionState === 'connected') { l.retries = 0; patchPeer(id, { status: 'connected' }); }
    if (pc.connectionState === 'failed') {
      patchPeer(id, { status: 'failed' });
      if (offerer && l.retries++ < MAX_RETRY) { pc.restartIce(); void offer(id, l); }   // changement de réseau : on retente
    }
  };
  if (offerer) {
    // les deux voies sont réservées d'emblée, même sans caméra : l'allumer plus tard ne demande aucune renégociation
    pc.addTransceiver(audioTrack() ?? 'audio', { direction: 'sendrecv' });
    pc.addTransceiver(videoTrack() ?? 'video', { direction: 'sendrecv', sendEncodings: [{ maxBitrate: 600_000 }] });
  }
  return l;
}
async function offer(id: number, l: Link) {
  await l.pc.setLocalDescription(await l.pc.createOffer());
  signal(id, { sdp: l.pc.localDescription, media: media() });
}

async function onSignal(from: number, name: string, data: any) {
  let l = links.get(from);
  if (data?.media) { if (l) patchPeer(from, { muted: !!data.media.muted, cam: !!data.media.cam }); }
  if (data?.sdp) {
    if (data.sdp.type === 'offer') {
      if (!l) { l = open(from, name, false); patchPeer(from, { muted: !!data.media?.muted, cam: !!data.media?.cam }); }
      await l.pc.setRemoteDescription(data.sdp);
      for (const t of l.pc.getTransceivers()) {
        t.direction = 'sendrecv';
        await t.sender.replaceTrack(t.receiver.track.kind === 'audio' ? audioTrack() : videoTrack());
      }
    } else { if (!l) return; await l.pc.setRemoteDescription(data.sdp); }
    for (const c of l.ice.splice(0)) await l.pc.addIceCandidate(c).catch(() => {});
    if (data.sdp.type === 'offer') { await l.pc.setLocalDescription(await l.pc.createAnswer()); signal(from, { sdp: l.pc.localDescription, media: media() }); }
  } else if (data?.ice && l) {
    if (l.pc.remoteDescription) await l.pc.addIceCandidate(data.ice).catch(() => {}); else l.ice.push(data.ice);
  }
}

let wired = false;
function wire() {
  if (wired) return; wired = true;
  // les signaux d'une même personne sont traités l'un après l'autre (une adresse réseau ne doit pas devancer la proposition)
  const chains = new Map<number, Promise<void>>();
  onSocket('gcall:signal', (m) => {
    if (m.conversationId !== state.conversationId || state.phase === 'idle') return;
    chains.set(m.from, (chains.get(m.from) ?? Promise.resolve()).then(() => onSignal(m.from, m.name, m.data)).catch(() => patchPeer(m.from, { status: 'failed' })));
  });
  onSocket('gcall:left', (m) => {
    if (m.conversationId !== state.conversationId) return;
    links.get(m.userId)?.pc.close(); links.delete(m.userId);
    set({ peers: state.peers.filter((p) => p.id !== m.userId) });
  });
  onSocket('gcall:kicked', (m) => { if (m.conversationId === state.conversationId) cleanup(m.taken ? 'Appel repris sur un autre appareil' : 'Vous ne faites plus partie de ce groupe'); });
  onSocket('gcall:state', (r: Room) => {
    const rooms = { ...state.rooms };
    if (r.members.length) rooms[r.conversationId] = r; else delete rooms[r.conversationId];
    set({ rooms });
    if (state.ring?.conversationId === r.conversationId && (!r.members.length || r.members.some((m) => m.id === myId))) stopRing();
  });
  onSocket('gcall:ring', (r: Ring) => {
    if (state.phase !== 'idle' || getCall().phase !== 'idle') return;
    window.clearTimeout(ringTimer);
    set({ ring: r });
    ringTimer = window.setTimeout(stopRing, RING_MS);
  });
  const sync = () => {
    getSocket()?.emit('gcall:list', (list: Room[]) => set({ rooms: Object.fromEntries(list.map((r) => [r.conversationId, r])) }));
    if (state.phase === 'active') { closeLinks(); set({ peers: [] }); enter(); }   // coupure réseau : on reprend sa place dans l'appel
  };
  onSocket('connect', sync);
  if (getSocket()?.connected) sync();
}
wire();

function enter() {
  const conversationId = state.conversationId;
  getSocket()?.emit('gcall:join', { conversationId, video: state.cam }, (r: any) => {
    if (state.phase === 'idle' || state.conversationId !== conversationId) { if (r?.ok) getSocket()?.emit('gcall:leave', { conversationId }); return; }   // raccroché entre-temps
    if (r?.error) return cleanup(r.error);
    set({ phase: 'active', startedAt: r.startedAt });
    for (const p of r.peers) void offer(p.id, open(p.id, p.name, true)).catch(() => patchPeer(p.id, { status: 'failed' }));
  });
}

export async function joinGroupCall(conversationId: number, title: string, video: boolean) {
  if (state.phase !== 'idle' || getCall().phase !== 'idle') return;
  if (!getSocket()?.connected) { set({ error: 'Connexion temps réel indisponible : réessayez dans un instant.' }); return; }
  stopRing();
  set({ ...IDLE, phase: 'joining', conversationId, title, cam: video, error: '' });
  try {
    if (!iceServers) { try { iceServers = (await api.get('/chat/call-config')).iceServers ?? []; } catch { /* nouvel essai au prochain appel */ } }
    const audio = { echoCancellation: true, noiseSuppression: true };
    const local = await navigator.mediaDevices.getUserMedia({ audio, video: video ? { ...CAMERA, facingMode: 'user' } : false });
    if ((state.phase as string) !== 'joining') { local.getTracks().forEach((t) => t.stop()); return; }
    set({ local });
    enter();
  } catch (e: any) {
    cleanup(e?.name === 'NotAllowedError' ? 'Autorisez le micro (et la caméra pour la vidéo) dans votre navigateur, puis réessayez.'
      : e?.name === 'NotFoundError' ? 'Aucun micro ou aucune caméra détecté sur cet appareil.' : 'Impossible de rejoindre l’appel.');
  }
}
export function leaveGroupCall() { if (state.conversationId) getSocket()?.emit('gcall:leave', { conversationId: state.conversationId }); cleanup(); }
export const dismissRing = () => stopRing();
export const dismissGroupError = () => set({ error: '' });
export const minimizeGroupCall = (minimized: boolean) => set({ minimized });
export function toggleGroupMute() { const muted = !state.muted; const t = audioTrack(); if (t) t.enabled = !muted; set({ muted }); tellAll(); }

async function sendCamera(t: MediaStreamTrack | null) {
  state.local?.getVideoTracks().forEach((old) => { old.stop(); state.local!.removeTrack(old); });
  if (t) state.local?.addTrack(t);
  for (const l of links.values()) for (const tr of l.pc.getTransceivers()) if (tr.receiver.track.kind === 'video') await tr.sender.replaceTrack(t).catch(() => {});
  set({ local: state.local ? new MediaStream(state.local.getTracks()) : null });
}
async function openCamera(facing: 'user' | 'environment') {
  try {
    const t = (await navigator.mediaDevices.getUserMedia({ video: { ...CAMERA, facingMode: facing } })).getVideoTracks()[0];
    if (state.phase !== 'active') { t.stop(); return; }   // appel quitté pendant l'ouverture : ne pas laisser la caméra allumée
    await sendCamera(t); set({ cam: true, facing }); tellAll();
  } catch { set({ error: 'La caméra n’a pas pu être ouverte sur cet appareil.' }); }
}
export async function toggleGroupCamera() {
  if (state.phase !== 'active') return;
  if (!state.cam) return openCamera(state.facing);
  set({ cam: false }); await sendCamera(null); tellAll();
}
export const flipGroupCamera = () => (state.cam ? openCamera(state.facing === 'user' ? 'environment' : 'user') : undefined);

// Retour dans l'application : le système a pu couper la caméra
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  window.setTimeout(() => { const t = videoTrack(); if (state.phase === 'active' && state.cam && (!t || t.readyState === 'ended' || t.muted)) void openCamera(state.facing); }, 800);
});
