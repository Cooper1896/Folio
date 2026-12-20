import type Database from 'better-sqlite3';
import initSql from './001_init.sql?raw';

export const CURRENT_SCHEMA_VERSION = 1;

export function runMigrations(db: Database.Database, sqlOverride?: string): void {
  const hasMeta = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'")
    .get() as { name: string } | undefined;

  if (!hasMeta) {
    db.exec(sqlOverride ?? initSql);
    return;
  }

  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
    | { value: string }
    | undefined;
  const current = row ? Number(row.value) : 0;

  if (current < 1) {
    db.exec(sqlOverride ?? initSql);
  }
}
