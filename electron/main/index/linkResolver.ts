import type Database from 'better-sqlite3';
import { getFolder, toPathKey } from '../vault/paths';

export function resolveTargetPathKey(
  db: Database.Database,
  sourcePathKey: string,
  targetStem: string,
): string | null {
  const cleaned = targetStem.replace(/\\/g, '/').replace(/\.md$/i, '').trim().normalize('NFC');
  if (!cleaned) return null;
  const cleanedLower = cleaned.toLowerCase();

  // 1. Explicit folder path
  if (cleaned.includes('/')) {
    const candidate = toPathKey(`${cleaned}.md`);
    const exact = db.prepare('SELECT path_key FROM notes WHERE path_key = ?').get(candidate) as
      | { path_key: string }
      | undefined;
    if (exact) return exact.path_key;
  }

  // 2. Same-folder stem match
  const sourceFolder = getFolder(sourcePathKey);
  const sameFolder = db
    .prepare('SELECT path_key FROM notes WHERE folder = ? AND stem_lower = ? ORDER BY length(rel_path), rel_path LIMIT 1')
    .get(sourceFolder, cleanedLower) as { path_key: string } | undefined;
  if (sameFolder) return sameFolder.path_key;

  // 3. Vault-wide stem match
  const vaultStem = db
    .prepare('SELECT path_key FROM notes WHERE stem_lower = ? ORDER BY length(rel_path), rel_path LIMIT 1')
    .get(cleanedLower) as { path_key: string } | undefined;
  if (vaultStem) return vaultStem.path_key;

  // 4. Title match (case-insensitive)
  const titleMatch = db
    .prepare('SELECT path_key FROM notes WHERE lower(title) = ? ORDER BY length(rel_path), rel_path LIMIT 1')
    .get(cleanedLower) as { path_key: string } | undefined;
  if (titleMatch) return titleMatch.path_key;

  // 5. Alias match
  const aliasMatch = db
    .prepare(
      `SELECT na.note_path_key AS path_key
       FROM note_aliases na
       JOIN notes n ON n.path_key = na.note_path_key
       WHERE na.alias_lower = ?
       ORDER BY length(n.rel_path), n.rel_path
       LIMIT 1`,
    )
    .get(cleanedLower) as { path_key: string } | undefined;
  if (aliasMatch) return aliasMatch.path_key;

  // 6. Database file stem match (allows [[Q1 Research Roadmap]] in notes to point to DBs gently? keep null unless note)
  return null;
}

export function reResolveAllLinks(db: Database.Database, targetStemLower?: string): number {
  const rows = targetStemLower
    ? (db
        .prepare(
          'SELECT id, source_path_key, target_stem, resolved_path_key FROM wiki_links WHERE target_stem_lower = ? OR resolved_path_key IS NULL',
        )
        .all(targetStemLower) as Array<{
        id: number;
        source_path_key: string;
        target_stem: string;
        resolved_path_key: string | null;
      }>)
    : (db
        .prepare('SELECT id, source_path_key, target_stem, resolved_path_key FROM wiki_links')
        .all() as Array<{
        id: number;
        source_path_key: string;
        target_stem: string;
        resolved_path_key: string | null;
      }>);

  const update = db.prepare('UPDATE wiki_links SET resolved_path_key = ? WHERE id = ?');
  let changed = 0;
  const tx = db.transaction(() => {
    for (const r of rows) {
      const next = resolveTargetPathKey(db, r.source_path_key, r.target_stem);
      if (next !== r.resolved_path_key) {
        update.run(next, r.id);
        changed++;
      }
    }
  });
  tx();
  return changed;
}
