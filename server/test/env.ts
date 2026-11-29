// Doit être importé EN PREMIER : isole chaque fichier de test dans sa propre base temporaire.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.STORAGE_DIR = path.join(dir, 'storage');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.AI_PROVIDER = 'none';
process.env.AI_DAILY_QUOTA_STUDENT = '1000';   // les tests posent beaucoup de questions ; la limite étudiante est testée explicitement (assist-features)
process.env.MAX_SUPERADMINS = '2';
process.env.ALLOW_REGISTRATION = 'true';
export const tmpDir = dir;
