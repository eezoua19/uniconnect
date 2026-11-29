// Intégrations inter-modules : les faits métier publiés sur le bus déclenchent
// notifications ciblées et mises à jour de progression. Centralisé ici pour garder
// les modules découplés (Partie 12 du cahier des charges).
import { on } from './lib/bus.ts';
import { all, get } from './db.ts';
import { notify, audienceStudents } from './lib/notify.ts';
import { registerAutomation } from './lib/automation.ts';

export function registerIntegrations() {
  registerAutomation();   // règles configurables par l'administration, en plus des intégrations ci-dessous
  on('learn.resource_published', (e) => {
    const c = get<any>('SELECT * FROM courses c WHERE c.id = ?', e.courseId);
    if (!c || c.status !== 'published') return;
    notify(audienceStudents({ program_id: c.program_id, level_id: c.level_id, group_id: c.group_id }).filter((id) => id !== e.actorId), {
      category: 'learn', title: 'Nouvelle ressource publiée', body: `${e.title} — ${c.title}`, link: `/learn/cours/${e.courseId}`, dedupeKey: `res:${e.resourceId}`,
    });
  });

  on('learn.assignment_created', (e) => {
    const c = get<any>('SELECT * FROM courses WHERE id = ?', e.courseId);
    if (!c) return;
    notify(audienceStudents({ program_id: c.program_id, level_id: c.level_id, group_id: c.group_id }), {
      category: 'assignment', title: 'Nouveau devoir', body: `${e.title} — à rendre le ${new Date(e.dueAt).toLocaleDateString('fr-FR')}`, link: `/learn/devoirs/${e.assignmentId}`, priority: 'high', dedupeKey: `asg:${e.assignmentId}`,
    });
  });

  on('learn.submission_graded', (e) => {
    notify([e.studentId], { category: 'assignment', title: 'Votre travail a été corrigé', body: e.assignmentTitle, link: `/learn/devoirs/${e.assignmentId}`, dedupeKey: `grade:${e.submissionId}` });
  });

  on('learn.submission_received', (e) => {
    notify([e.teacherId], { category: 'assignment', title: 'Nouveau dépôt à corriger', body: e.title, link: `/learn/devoirs/${e.assignmentId}`, priority: 'low', dedupeKey: `sub:${e.assignmentId}:${new Date().toISOString().slice(0, 13)}` });
  });

  on('planning.entry_changed', (e) => {
    const students = audienceStudents({ group_id: e.groupId });
    const targets = e.kind === 'created' ? students : [...students];
    notify(targets, { category: 'planning', title: e.kind === 'cancelled' ? 'Cours annulé' : e.kind === 'created' ? 'Nouveau créneau' : 'Emploi du temps modifié', body: e.summary, link: '/planning', priority: e.kind === 'cancelled' ? 'high' : 'normal', dedupeKey: `tt:${e.entryId}:${e.kind}:${Date.now()}` });
    if (e.kind !== 'created') notify([e.teacherId], { category: 'planning', title: 'Votre planning a changé', body: e.summary, link: '/planning', dedupeKey: `ttt:${e.entryId}:${Date.now()}` });
  });

  on('campus.announcement_published', (e) => {
    const a = get<any>('SELECT * FROM announcements WHERE id = ?', e.announcementId);
    if (!a || a.archived) return;
    const targets = (a.target_program_id || a.target_level_id || a.target_group_id)
      ? audienceStudents({ program_id: a.target_program_id, level_id: a.target_level_id, group_id: a.target_group_id })
      : all<{ id: number }>("SELECT id FROM users WHERE status = 'active'").map((r) => r.id);
    notify(targets.filter((id) => id !== a.author_id), {
      category: 'campus', title: a.is_official ? `Communication officielle : ${a.title}` : a.title, body: a.summary ?? undefined, link: `/campus/${a.id}`, priority: a.is_official ? 'high' : 'normal', dedupeKey: `ann:${a.id}`,
    });
  });

  on('lost.status_changed', (e) => {
    if (e.actorId === e.reporterId) return;
    notify([e.reporterId], { category: 'lost', title: `Mise à jour de votre déclaration`, body: `${e.title} — statut : ${e.status}`, link: `/trouve/${e.itemId}`, dedupeKey: `lost:${e.itemId}:${e.status}` });
  });

  on('group.member_added', (e) => {
    notify([e.userId], { category: 'group', title: `Invitation au groupe « ${e.groupName} »`, link: `/groupes/${e.groupId}`, dedupeKey: `ginv:${e.groupId}:${e.userId}` });
  });

  on('group.task_assigned', (e) => {
    notify([e.assigneeId], { category: 'group', title: 'Une tâche vous a été assignée', body: e.title, link: `/groupes/${e.groupId}`, dedupeKey: `task:${e.taskId}:${e.assigneeId}` });
  });

  on('event.registration', (e) => {
    notify([e.userId], { category: 'event', title: 'Inscription confirmée', body: e.title, link: `/evenements/${e.eventId}`, dedupeKey: `evreg:${e.eventId}:${e.userId}` });
  });

  on('event.cancelled', (e) => {
    const regs = all<{ user_id: number }>("SELECT user_id FROM event_registrations WHERE event_id = ? AND status != 'cancelled'", e.eventId).map((r) => r.user_id);
    notify(regs, { category: 'event', title: 'Événement annulé', body: e.title, link: `/evenements/${e.eventId}`, priority: 'high', dedupeKey: `evcancel:${e.eventId}` });
  });

  on('support.ticket_created', (e) => {
    const staff = all<{ user_id: number }>('SELECT user_id FROM service_staff WHERE service_id = ?', e.serviceId).map((r) => r.user_id);
    notify(staff, { category: 'support', title: `Nouvelle demande (${e.number})`, body: e.subject, link: `/support/${e.ticketId}`, dedupeKey: `ticket:${e.ticketId}` });
  });

  on('support.ticket_updated', (e) => {
    notify([e.requesterId].filter((id) => id !== e.actorId), { category: 'support', title: `Votre demande ${e.number} a été mise à jour`, body: e.message, link: `/support/${e.ticketId}`, dedupeKey: `ticketu:${e.ticketId}:${new Date().toISOString().slice(0, 16)}` });
  });

  on('opportunity.approved', (e) => {
    const subscribers = all<{ user_id: number }>('SELECT user_id FROM opportunity_alerts WHERE kind = ?', e.kind).map((r) => r.user_id);
    notify(subscribers.filter((id) => id !== e.submittedBy), { category: 'opportunity', title: `Nouvelle opportunité : ${e.title}`, link: `/opportunites/${e.opportunityId}`, dedupeKey: `opp:${e.opportunityId}` });
  });

  on('security.alert', (e) => {
    if (e.userId) notify([e.userId], { category: 'security', title: e.title, body: e.body, link: '/profil/securite', priority: 'high', dedupeKey: `sec:${e.title}:${new Date().toISOString().slice(0, 13)}` });
  });
}
