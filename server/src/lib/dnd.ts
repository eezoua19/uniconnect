import { all, get } from '../db.ts';

/** « Ne pas déranger » : décidé par la personne (interrupteur manuel et/ou automatique pendant ses cours). Rien ne s'active sans son choix. */
export interface DndSettings { dnd_manual: number; dnd_in_class: number; dnd_allow_urgent: number; dnd_buffer_min: number }
export interface DndState { active: boolean; reason: 'manual' | 'class' | null; allowUrgent: boolean; until?: string }
export interface Slot { starts_at: string; ends_at: string; status: string }

/** Fonction pure : la séance en cours (marge comprise) parmi des créneaux, sans compter ceux qui sont annulés. */
export function currentSlot(slots: Slot[], nowMs: number, bufferMin: number): Slot | null {
  const buf = Math.max(0, bufferMin) * 60_000;
  for (const s of slots) {
    if (s.status === 'cancelled') continue;
    if (Date.parse(s.starts_at) - buf <= nowMs && nowMs <= Date.parse(s.ends_at) + buf) return s;
  }
  return null;
}

/** Fonction pure : l'état déduit des réglages et des créneaux. Le manuel prime ; « en cours de cours » ne joue que si la personne l'a choisi. */
export function decideDnd(s: Partial<DndSettings> | undefined | null, slots: Slot[], nowMs: number): DndState {
  const allowUrgent = s ? !!s.dnd_allow_urgent : true;
  if (!s) return { active: false, reason: null, allowUrgent };
  if (s.dnd_manual) return { active: true, reason: 'manual', allowUrgent };
  if (s.dnd_in_class) {
    const slot = currentSlot(slots, nowMs, s.dnd_buffer_min ?? 5);
    if (slot) return { active: true, reason: 'class', allowUrgent, until: new Date(Date.parse(slot.ends_at) + Math.max(0, s.dnd_buffer_min ?? 5) * 60_000).toISOString() };
  }
  return { active: false, reason: null, allowUrgent };
}

export function dndSettingsOf(userId: number) {
  return get<DndSettings>('SELECT dnd_manual, dnd_in_class, dnd_allow_urgent, dnd_buffer_min FROM notification_settings WHERE user_id = ?', userId);
}

/** État actuel d'une personne (lecture de ses réglages, puis de son emploi du temps seulement si l'option « pendant les cours » est cochée). */
export function dndState(userId: number, nowMs = Date.now()): DndState {
  const s = dndSettingsOf(userId);
  if (!s || (!s.dnd_manual && !s.dnd_in_class)) return { active: false, reason: null, allowUrgent: s ? !!s.dnd_allow_urgent : true };
  let slots: Slot[] = [];
  if (!s.dnd_manual && s.dnd_in_class) {
    const buf = (s.dnd_buffer_min ?? 5) * 60_000;
    const from = new Date(nowMs - buf - 60_000).toISOString(), to = new Date(nowMs + buf + 60_000).toISOString();
    slots = allSlots(userId, from, to);
  }
  return decideDnd(s, slots, nowMs);
}

function allSlots(userId: number, from: string, to: string): Slot[] {
  return all<Slot>(
    `SELECT t.starts_at, t.ends_at, t.status FROM timetable_entries t
     WHERE t.starts_at <= ? AND t.ends_at >= ? AND t.status != 'cancelled'
       AND (t.teacher_id = ? OR t.group_id = (SELECT group_id FROM users WHERE id = ?))`,
    to, from, userId, userId,
  );
}
