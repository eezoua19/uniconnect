// Bus d'événements interne : les modules publient des faits métier,
// les intégrations (notifications, progression, temps réel) s'y abonnent.
// Un abonné en échec ne bloque jamais l'opération d'origine.

export interface DomainEvents {
  'learn.resource_published': { courseId: number; resourceId: number; title: string; actorId: number };
  'learn.assignment_created': { courseId: number; assignmentId: number; title: string; dueAt: string; actorId: number };
  'learn.submission_graded': { submissionId: number; studentId: number; assignmentTitle: string; assignmentId: number };
  'learn.submission_received': { assignmentId: number; studentId: number; teacherId: number; title: string };
  'planning.entry_changed': { entryId: number; groupId: number; teacherId: number; summary: string; kind: 'created' | 'modified' | 'cancelled' };
  'campus.announcement_published': { announcementId: number };
  'lost.status_changed': { itemId: number; reporterId: number; status: string; title: string; actorId: number };
  'group.member_added': { groupId: number; userId: number; groupName: string; actorId: number };
  'group.task_assigned': { taskId: number; groupId: number; assigneeId: number; title: string; actorId: number };
  'event.registration': { eventId: number; userId: number; title: string };
  'event.cancelled': { eventId: number; title: string };
  'support.ticket_created': { ticketId: number; serviceId: number; number: string; subject: string };
  'support.ticket_updated': { ticketId: number; requesterId: number; number: string; status: string; actorId: number; message?: string };
  'opportunity.approved': { opportunityId: number; kind: string; title: string; submittedBy: number };
  'attendance.recorded': { sessionId: number; studentId: number; status: string };
  'security.alert': { userId: number | null; title: string; body: string };
}

type Handler<K extends keyof DomainEvents> = (payload: DomainEvents[K]) => void;
const handlers = new Map<string, Handler<any>[]>();

export function on<K extends keyof DomainEvents>(event: K, fn: Handler<K>) {
  const list = handlers.get(event) ?? [];
  list.push(fn);
  handlers.set(event, list);
}

const anyHandlers: ((event: string, payload: unknown) => void)[] = [];
/** Abonné à TOUS les événements (moteur d'automatisation). Un échec n'interrompt jamais l'opération d'origine. */
export function onAny(fn: (event: string, payload: unknown) => void) { anyHandlers.push(fn); }

export function publish<K extends keyof DomainEvents>(event: K, payload: DomainEvents[K]) {
  for (const fn of anyHandlers) {
    try { fn(event, payload); } catch (e) { console.error(`[bus] abonné global en échec pour ${event}`, e); }
  }
  for (const fn of handlers.get(event) ?? []) {
    try {
      fn(payload);
    } catch (e) {
      console.error(`[bus] abonné en échec pour ${event}`, e);
    }
  }
}
