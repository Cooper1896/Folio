import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrations';
import { createLogger } from '../util/logger';

const log = createLogger('sqlite');

export interface OpenedDatabase {
  db: Database.Database;
  rebuilt: boolean;
}

export function openWriteDatabase(dbPath: string, sqlOverride?: string): OpenedDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  let rebuilt = false;
  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('temp_store = MEMORY');
    db.pragma('cache_size = -64000');
    db.pragma('mmap_size = 268435456');

    if (dbPath !== ':memory:') {
      const check = db.pragma('quick_check(1)') as Array<{ quick_check: string }>;
      if (!check[0] || check[0].quick_check !== 'ok') {
        throw new Error(`quick_check failed: ${JSON.stringify(check)}`);
      }
    }
    runMigrations(db, sqlOverride);
    return { db, rebuilt };
  } catch (e) {
    log.error('Database failed integrity check or migration, rebuilding:', e);
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close failure
      }
      db = null;
    }
    if (dbPath !== ':memory:' && fs.existsSync(dbPath)) {
      const backup = `${dbPath}.corrupt.${Date.now()}`;
      try {
        fs.renameSync(dbPath, backup);
      } catch {
        fs.unlinkSync(dbPath);
      }
      for (const suffix of ['-wal', '-shm']) {
        try {
          if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
        } catch {
          // ignore cleanup failure
        }
      }
    }
    rebuilt = true;
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('temp_store = MEMORY');
    db.pragma('cache_size = -64000');
    db.pragma('mmap_size = 268435456');
    runMigrations(db, sqlOverride);
    return { db, rebuilt };
  }
}

export function openReadDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  db.pragma('query_only = ON');
  return db;
}
