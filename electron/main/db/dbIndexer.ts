import type Database from 'better-sqlite3';
import YAML from 'yaml';
import { databaseYamlSchema } from '../db/schema';
import { sha256Hex } from '../util/hash';
import { toPathKey } from '../vault/paths';
import { createLogger } from '../util/logger';

const log = createLogger('dbIndexer');

export function indexDatabaseFileInDb(
  db: Database.Database,
  relPath: string,
  buffer: Buffer | Uint8Array,
  mtimeMs: number,
): boolean {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const raw = buf.toString('utf8');
  let parsedRaw: unknown;
  try {
    parsedRaw = YAML.parse(raw);
  } catch (e) {
    log.warn(`YAML parse error in ${relPath}:`, e);
    return false;
  }
  const validated = databaseYamlSchema.safeParse(parsedRaw);
  if (!validated.success) {
    log.warn(`Invalid database schema in ${relPath}:`, validated.error.message);
    return false;
  }
  const spec = validated.data;
  const pathKey = toPathKey(relPath);
  const contentHash = sha256Hex(buf);

  db.prepare(
    `INSERT INTO databases (db_id, path_key, rel_path, name, source_folder, source_tag, schema_json, views_json, mtime_ms, content_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(db_id) DO UPDATE SET
       path_key=excluded.path_key,
       rel_path=excluded.rel_path,
       name=excluded.name,
       source_folder=excluded.source_folder,
       source_tag=excluded.source_tag,
       schema_json=excluded.schema_json,
       views_json=excluded.views_json,
       mtime_ms=excluded.mtime_ms,
       content_hash=excluded.content_hash`,
  ).run(
    spec.id,
    pathKey,
    relPath,
    spec.name,
    JSON.stringify(spec.source.folders ?? []),
    spec.source.includeTag ?? null,
    JSON.stringify(spec.columns),
    JSON.stringify(spec.views),
    mtimeMs,
    contentHash,
  );
  return true;
}

export function removeDatabaseByPathInDb(db: Database.Database, pathKey: string): void {
  db.prepare('DELETE FROM databases WHERE path_key = ?').run(pathKey);
}
