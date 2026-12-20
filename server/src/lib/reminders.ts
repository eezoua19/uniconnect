import { all, get } from '../db.ts';
import { notify, audienceStudents } from './notify.ts';

/** Délais des rappels envoyés par le serveur (la personne n'a pas besoin d'ouvrir l'application : la notification arrive sur son appareil). */
export const CLASS_REMINDER_MIN = 15;
export const DEADLINE_REMINDER_H = 2;

/**
 * Rappels de dernière minute, rejoués à chaque passage du planificateur mais envoyés une seule fois par personne grâce à la clé de déduplication :
 *  - un cours (ou examen) qui commence dans 15 minutes : étudiants du groupe et enseignant (créneaux annulés exclus) ;
 *  - un devoir à rendre dans moins de 2 heures : seulement les étudiants qui n'ont encore rien déposé.
 * Les préférences de chacun s'appliquent (catégorie désactivée, « Ne pas déranger », plage de silence) : rien n'est forcé.
 * Retourne le nombre de créneaux et de devoirs concernés (utile aux tests).
 */
export function remindClassesAndDeadlines(nowMs = Date.now()) {
  const t = new Date(nowMs).toISOString();
  let classes = 0, deadlines = 0;

  const in15 = new Date(nowMs + CLASS_REMINDER_MIN * 60_000).toISOString();
  for (const e of all<any>(
    `SELECT t.id, t.kind, t.starts_at, t.teacher_id, t.group_id, s.name AS subject, r.name AS room
     FROM timetable_entries t JOIN subjects s ON s.id = t.subject_id JOIN rooms r ON r.id = t.room_id
     WHERE t.status != 'cancelled' AND t.starts_at > ? AND t.starts_at <= ?`, t, in15,
  )) {
    classes++;
    const who = new Set<number>(audienceStudents({ group_id: e.group_id }));
    who.add(e.teacher_id);
    const mins = Math.max(1, Math.round((Date.parse(e.starts_at) - nowMs) / 60_000));
    notify(who, {
      category: 'planning', title: `${e.kind === 'EXAMEN' ? 'Examen' : 'Cours'} dans ${mins} min : ${e.subject}`, body: `Salle ${e.room}`,
      link: '/planning', priority: e.kind === 'EXAMEN' ? 'high' : 'normal',
      dedupeKey: `remind:slot:${e.id}:${e.starts_at}`,   // un créneau déplacé est rappelé de nouveau
    });
  }

  const in2h = new Date(nowMs + DEADLINE_REMINDER_H * 3600_000).toISOString();
  for (const a of all<any>(
    `SELECT a.id, a.title, c.program_id, c.level_id, c.group_id FROM assignments a JOIN courses c ON c.id = a.course_id
     WHERE a.due_at > ? AND a.due_at <= ? AND c.status = 'published'`, t, in2h,
  )) {
    const students = audienceStudents({ program_id: a.program_id, level_id: a.level_id, group_id: a.group_id })
      .filter((id) => !get('SELECT 1 FROM submissions WHERE assignment_id = ? AND student_id = ?', a.id, id));
    if (!students.length) continue;
    deadlines++;
    notify(students, { category: 'assignment', title: 'Dernières heures pour rendre un devoir', body: a.title, link: `/learn/devoirs/${a.id}`, priority: 'high', dedupeKey: `remind:asg2:${a.id}` });
  }
  return { classes, deadlines };
}
