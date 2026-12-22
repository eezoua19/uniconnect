import type { Socket } from 'socket.io-client';
import type { QueryClient } from '@tanstack/react-query';

let socket: Socket | null = null;
let pending = false;
let generation = 0; // invalide une connexion demandée puis annulée (déconnexion) avant la fin du chargement
const listeners = new Map<string, Set<(p: any) => void>>();

/** La bibliothèque temps réel (≈ 40 ko) n'est chargée qu'après l'affichage de la page : elle ne retarde pas le premier rendu. */
export function connectSocket(qc: QueryClient) {
  if (socket || pending) return;
  pending = true;
  const mine = ++generation;
  // Après l'affichage ET un court répit : le chargement et l'analyse de la bibliothèque ne doivent pas gêner le premier rendu.
  // Rien n'est perdu : les listes se rechargent par requêtes, et à la connexion le serveur renvoie l'état courant.
  window.setTimeout(() => {
    if (mine !== generation) { pending = false; return; }
    import('socket.io-client').then(({ io }) => {
      pending = false;
      if (mine !== generation || socket) return;
      start(io, qc);
    }, () => { pending = false; });
  }, 1500);
}

function start(io: typeof import('socket.io-client').io, qc: QueryClient) {
  socket = io({ path: '/socket.io', withCredentials: true, reconnection: true, reconnectionDelayMax: 8000 });
  socket.on('connect', () => {
    emit('connect', null);
    qc.invalidateQueries({ queryKey: ['conversations'] });   // arrivées annoncées avant que cette connexion soit prête
  });
  // « en ligne » suit les arrivées et les départs tout de suite, sans recharger la liste
  socket.on('presence', (p: { userId: number; online: boolean }) => qc.setQueryData(['conversations'], (list: any) => (!Array.isArray(list) ? list
    : list.map((c: any) => (c.members?.some((m: any) => m.id === p.userId) ? { ...c, members: c.members.map((m: any) => (m.id === p.userId ? { ...m, online: p.online } : m)) } : c)))));
  socket.on('notification', (n) => {
    qc.invalidateQueries({ queryKey: ['notifications'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    emit('notification', n);
  });
  socket.on('conversation', () => qc.invalidateQueries({ queryKey: ['conversations'] }));
  socket.on('group', (p) => qc.invalidateQueries({ queryKey: ['group', p?.id] }));
  // À la reconnexion, on resynchronise ce qui a pu être manqué
  socket.io.on('reconnect', () => {
    qc.invalidateQueries({ queryKey: ['conversations'] });
    qc.invalidateQueries({ queryKey: ['messages'] });
    qc.invalidateQueries({ queryKey: ['notifications'] });
  });
  for (const ev of ['message', 'read', 'typing', 'presence', 'message_deleted', 'delivered', 'reaction', 'message_updated', 'pins', 'gcall:ring', 'gcall:state', 'gcall:signal', 'gcall:left', 'gcall:kicked', 'status', 'status_view', 'call:incoming', 'call:accepted', 'call:signal', 'call:ended', 'call:taken', 'game:state', 'game:closed']) socket.on(ev, (p) => emit(ev, p));
}

export function disconnectSocket() {
  generation++; pending = false;
  socket?.disconnect();
  socket = null;
}

export function getSocket() { return socket; }

function emit(ev: string, payload: any) {
  listeners.get(ev)?.forEach((fn) => fn(payload));
}

export function onSocket(ev: string, fn: (p: any) => void) {
  if (!listeners.has(ev)) listeners.set(ev, new Set());
  listeners.get(ev)!.add(fn);
  return () => { listeners.get(ev)?.delete(fn); };
}
