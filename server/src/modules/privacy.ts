import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { all, get, run, tx, now } from '../db.ts';
import { requireAuth, SESSION_COOKIE } from '../lib/auth.ts';
import { parse, HttpError } from '../lib/http.ts';
import { audit } from '../lib/audit.ts';
import { hashPassword, verifyPassword, randomToken } from '../lib/security.ts';
import { config } from '../config.ts';
import { removeStatuses } from './status.ts';
import { removeClubPosts } from './social.ts';
import { keepGroupsManaged } from './chat.ts';

/**
 * Droits des personnes : export de ses propres données et demande de suppression du compte.
 * La suppression est une ANONYMISATION : l'identité et les données personnelles sont effacées, mais les écritures
 * académiques (copies, notes, présences, résultats) sont conservées sans lien nominatif, car l'établissement doit
 * pouvoir justifier un résultat ; les messages envoyés restent visibles des autres membres sous « Compte supprimé ».
 */
export const router = Router();

const limiter = rateLimit({
  windowMs: 15 * 60_000, limit: config.env === 'test' ? 1000 : 10, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Trop de tentatives. Réessayez dans quelques minutes.' } },
});

// Tables dont chaque ligne appartient à l'utilisateur : [clé de l'export, table, colonne propriétaire]
const OWNED: [string, string, string][] = [
  ['notifications', 'notifications', 'user_id'],
  ['preferences_notifications', 'notification_prefs', 'user_id'],
  ['favoris', 'favorites', 'user_id'],
  ['objectifs', 'goals', 'user_id'],
  ['activite', 'activity_log', 'user_id'],
  ['depots', 'submissions', 'student_id'],
  ['presences', 'attendance_records', 'student_id'],
  ['resultats_officiels', 'official_results', 'student_id'],
  ['inscriptions_evenements', 'event_registrations', 'user_id'],
  ['alertes_opportunites', 'opportunity_alerts', 'user_id'],
  ['objets_declares', 'lost_items', 'reporter_id'],
  ['demandes_support', 'tickets', 'requester_id'],
  ['messages_envoyes', 'messages', 'sender_id'],
  ['historique_connexions', 'login_history', 'user_id'],
  ['clubs', 'club_members', 'user_id'],
  ['publications_clubs', 'club_posts', 'user_id'],
  ['entraide', 'help_posts', 'user_id'],
  ['statuts', 'statuses', 'user_id'],
  ['annonces_marketplace', 'market_listings', 'seller_id'],
  ['paiements_marketplace', 'market_payments', 'user_id'],
  ['reactions', 'message_reactions', 'user_id'],
  ['messages_favoris', 'message_stars', 'user_id'],
  ['messages_programmes', 'scheduled_messages', 'user_id'],
  ['votes_sondages', 'poll_votes', 'user_id'],
  ['rappels_messages', 'message_reminders', 'user_id'],
];

router.get('/export', requireAuth, limiter, (req, res) => {
  const id = req.user!.id;
  const profile = get<any>(
    `SELECT id, email, first_name, last_name, status, matricule, department_id, program_id, level_id, group_id, bio, headline, skills, links, profile_visibility, phone, show_online, mfa_enabled, onboarded_at, created_at, last_seen_at
     FROM users WHERE id = ?`, id);
  const out: Record<string, unknown> = {
    genere_le: now(),
    notice: "Export de vos données personnelles dans UniConnect. Les messages d'autres personnes, les notes internes du personnel et les secrets de sécurité (mot de passe, double authentification) n'y figurent pas.",
    profil: profile,
    roles: all('SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?', id).map((r: any) => r.code),
  };
  for (const [key, table, col] of OWNED) out[key] = all(`SELECT * FROM ${table} WHERE ${col} = ?`, id);
  out.messages_support = all('SELECT id, ticket_id, body, created_at FROM ticket_messages WHERE author_id = ? AND internal = 0', id);
  out.conversations_assistant = all<any>('SELECT * FROM assistant_conversations WHERE user_id = ?', id).map((c) => ({
    ...c, messages: all('SELECT role, content, created_at FROM assistant_messages WHERE conversation_id = ? ORDER BY id', c.id),
  }));
  audit(req, 'privacy.export', 'user', id);
  res.setHeader('Content-Disposition', 'attachment; filename="mes-donnees-uniconnect.json"');
  res.setHeader('Cache-Control', 'no-store');
  res.json(out);
});

router.post('/delete-account', requireAuth, limiter, (req, res) => {
  const u = req.user!;
  const b = parse(z.object({ password: z.string().max(200), confirmation: z.literal('SUPPRIMER') }), req.body);
  const row = get<any>('SELECT password_hash FROM users WHERE id = ?', u.id);
  if (!verifyPassword(b.password, row.password_hash)) {
    audit(req, 'privacy.delete_refused', 'user', u.id, { reason: 'mot de passe' }, 'warning');
    throw new HttpError(401, 'Mot de passe incorrect', 'invalid_credentials');
  }
  if (u.roles.some((r) => r === 'admin' || r === 'superadmin')) {
    throw new HttpError(409, "Un compte d'administration ne peut pas se supprimer lui-même : demandez-le à un Super Administrateur.", 'admin_account');
  }
  tx(() => {
    // Données purement personnelles : supprimées
    for (const t of ['sessions', 'notifications', 'notification_prefs', 'favorites', 'goals', 'activity_log', 'user_blocks', 'student_cards', 'offline_sync_records', 'opportunity_alerts', 'password_resets', 'event_registrations', 'user_permissions', 'user_roles', 'club_members', 'help_posts']) {
      if (t === 'user_blocks') run('DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?', u.id, u.id);
      else run(`DELETE FROM ${t} WHERE user_id = ?`, u.id);
    }
    // Clubs : un club resté sans membre est fermé ; un club resté sans responsable confie ce rôle à son plus ancien membre
    run('UPDATE clubs SET archived_at = ? WHERE archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = clubs.id)', now());
    run(`UPDATE club_members SET role = 'lead' WHERE rowid IN (
           SELECT (SELECT m.rowid FROM club_members m WHERE m.club_id = c.id ORDER BY m.joined_at, m.user_id LIMIT 1) FROM clubs c
           WHERE c.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM club_members l WHERE l.club_id = c.id AND l.role = 'lead'))`);
    // Statuts (et leurs photos), vues et réactions : supprimés
    removeStatuses(all<{ id: number }>('SELECT id FROM statuses WHERE user_id = ?', u.id).map((r) => r.id));
    // Publications dans les clubs (et leurs photos) : supprimées
    removeClubPosts(all<{ id: number }>('SELECT id FROM club_posts WHERE user_id = ?', u.id).map((r) => r.id));
    // Marketplace : annonces retirées ; les paiements restent pour la comptabilité, sans le numéro de téléphone
    run("UPDATE market_listings SET status = 'archived' WHERE seller_id = ?", u.id);
    run("UPDATE market_payments SET phone = '' WHERE user_id = ?", u.id);
    run('DELETE FROM status_views WHERE viewer_id = ?', u.id);
    for (const t of ['message_reactions', 'message_stars', 'scheduled_messages', 'poll_votes', 'message_reminders']) run(`DELETE FROM ${t} WHERE user_id = ?`, u.id);
    run('DELETE FROM assistant_conversations WHERE user_id = ?', u.id); // supprime aussi les messages (CASCADE)
    run('DELETE FROM conversation_members WHERE user_id = ?', u.id);
    keepGroupsManaged();
    run("UPDATE conversations SET avatar_file_id = NULL WHERE avatar_file_id IN (SELECT id FROM files WHERE owner_id = ? AND scope = 'chat')", u.id);
    run('UPDATE files SET deleted_at = ? WHERE owner_id = ? AND scope IN (?, ?) AND deleted_at IS NULL', now(), u.id, 'avatar', 'chat');
    run('UPDATE login_history SET email = ?, ip = NULL, user_agent = NULL WHERE user_id = ?', `supprime-${u.id}@supprime.invalid`, u.id);
    // Identité : anonymisée. Le compte devient inutilisable (suspendu, mot de passe aléatoire non communiqué).
    run(
      `UPDATE users SET email = ?, first_name = 'Compte', last_name = 'supprimé', status = 'suspended', matricule = NULL, avatar_file_id = NULL, bio = NULL, headline = NULL, skills = '[]', links = '{}', profile_visibility = 'private', phone = NULL,
         password_hash = ?, mfa_secret = NULL, mfa_enabled = 0, show_online = 0, updated_at = ? WHERE id = ?`,
      `supprime-${u.id}@supprime.invalid`, hashPassword(randomToken(24)), now(), u.id,
    );
  });
  audit(req, 'privacy.account_deleted', 'user', u.id, null, 'warning');
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});
