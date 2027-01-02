import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, db, PW, type World } from './helpers.ts';
import { purgeDemoAccounts } from '../src/lib/purgeDemo.ts';

let w: World;
before(async () => { w = await boot(); });
after(() => w.close());

describe('Suppression des comptes de démonstration', () => {
  test('les comptes @demo disparaissent avec ce qui en dépend ; les comptes réels et leur contenu restent ; simulation sans effet', () => {
    const real = w.ids.stu1, realBefore = db.get<any>('SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE ?', '%@demo.uniconnect.ci').n;
    const mkDemo = (name: string) => db.run('INSERT INTO users(email, password_hash, first_name, last_name, onboarded_at) VALUES (?,?,?,?,?)', `${name}@demo.uniconnect.ci`, 'x', name, 'Demo', new Date().toISOString()).id;
    const d1 = mkDemo('etudiant1'), d2 = mkDemo('admin');
    // Contenu qui dépend des comptes de démonstration, sans effacement en cascade dans le schéma
    const conv = db.run("INSERT INTO conversations(kind, created_by) VALUES ('direct', ?)", d1).id;
    db.run('INSERT INTO conversation_members(conversation_id, user_id) VALUES (?,?)', conv, d1);
    db.run('INSERT INTO conversation_members(conversation_id, user_id) VALUES (?,?)', conv, d2);
    const msg = db.run("INSERT INTO messages(conversation_id, sender_id, body, client_id) VALUES (?,?,'bonjour','purge-msg')", conv, d1).id;
    db.run("INSERT INTO message_reactions(message_id, user_id, emoji) VALUES (?,?,'👍')", msg, d2);
    db.run("INSERT INTO notifications(user_id, category, title, dedupe_key) VALUES (?, 'learn', 'démo', 'purge-1')", d1);
    db.run("INSERT INTO notifications(user_id, category, title, dedupe_key) VALUES (?, 'learn', 'réel', 'purge-2')", real);

    db.run("INSERT INTO settings(key, value) VALUES ('demo.mode','true') ON CONFLICT(key) DO UPDATE SET value='true'");
    const dry = purgeDemoAccounts(false);
    assert.equal(dry.applied, false);
    assert.equal(db.get<any>("SELECT value FROM settings WHERE key = 'demo.mode'").value, 'true', 'la simulation ne change pas le réglage');
    assert.equal(dry.demoAccounts, 2);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@demo.uniconnect.ci'").n, 2, 'la simulation ne supprime rien');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM messages WHERE id = ?', msg).n, 1);

    const done = purgeDemoAccounts(true);
    assert.equal(done.applied, true);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@demo.uniconnect.ci'").n, 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE ?', '%@demo.uniconnect.ci').n, realBefore, 'aucun compte réel supprimé');
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM messages WHERE id = ?', msg).n, 0);
    assert.equal(db.get<any>('SELECT COUNT(*) AS n FROM conversations WHERE id = ?', conv).n, 0);
    assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM notifications WHERE dedupe_key = 'purge-2'").n, 1, 'la notification du compte réel reste');
    assert.equal(db.all<any>('PRAGMA foreign_key_check').length, 0, 'aucune ligne orpheline');
    assert.equal(db.get<any>("SELECT value FROM settings WHERE key = 'demo.mode'").value, 'false', 'la pastille « Démo » est retirée');
    assert.equal(purgeDemoAccounts(true).demoAccounts, 0, 'rien à refaire une seconde fois');
  });
  test('le mot de passe public ne peut plus ouvrir de compte après la suppression', async () => {
    const r = await fetch(`${w.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'etudiant1@demo.uniconnect.ci', password: PW }) });
    assert.equal(r.status, 401);
  });
});
