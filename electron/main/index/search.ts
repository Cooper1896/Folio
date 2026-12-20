import type Database from 'better-sqlite3';
import type { SearchHit } from '@shared/types/index';
import { hasCJK, isShortCJKQuery } from '@shared/text/cjk';
import { escapeSqlLike } from '../util/sql';

const CJK_RUN_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sanitizeSnippet(raw: string): string {
  // Keep only <mark> and </mark> emitted by FTS5 snippet()
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&lt;mark&gt;/g, '<mark>')
    .replace(/&lt;\/mark&gt;/g, '</mark>');
}

function buildFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' ');
}

export function getTagsForNotes(db: Database.Database, pathKeys: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (pathKeys.length === 0) return map;
  const placeholders = pathKeys.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT DISTINCT note_path_key, tag FROM note_tags
       WHERE note_path_key IN (${placeholders})
       ORDER BY tag`,
    )
    .all(...pathKeys) as Array<{ note_path_key: string; tag: string }>;
  for (const r of rows) {
    let arr = map.get(r.note_path_key);
    if (!arr) {
      arr = [];
      map.set(r.note_path_key, arr);
    }
    arr.push(r.tag);
  }
  return map;
}

interface RawNoteHit {
  path_key: string;
  rel_path: string;
  folder: string;
  title: string;
  snippet: string;
  score: number;
  updated_at: string;
  bl: number;
}

export function searchVault(
  db: Database.Database,
  query: string,
  scope: 'all' | 'notes' | 'databases' = 'all',
  tag?: string,
  limit = 40,
): SearchHit[] {
  const trimmed = query.trim();
  const normTag = tag ? tag.replace(/^#/, '').trim().toLowerCase() : undefined;
  const hits: SearchHit[] = [];

  if (scope === 'all' || scope === 'databases') {
    const dbRows = db
      .prepare('SELECT rel_path, path_key, name FROM databases')
      .all() as Array<{ rel_path: string; path_key: string; name: string }>;
    const qLower = trimmed.toLowerCase();
    for (const d of dbRows) {
      if (!qLower || d.name.toLowerCase().includes(qLower) || d.rel_path.toLowerCase().includes(qLower)) {
        hits.push({
          kind: 'database',
          pathKey: d.path_key,
          relPath: d.rel_path,
          folder: d.rel_path.includes('/') ? d.rel_path.slice(0, d.rel_path.lastIndexOf('/')) : '',
          title: d.name,
          snippetHtml: escapeHtml('Multi-view database'),
          score: d.name.toLowerCase().includes(qLower) ? 100 : 10,
          tags: [],
          backlinkCount: 0,
          updatedAt: new Date().toISOString(),
        });
      }
    }
    if (scope === 'databases') return hits.slice(0, limit);
  }

  const tagClause = normTag
    ? ' AND EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_path_key = n.path_key AND nt.tag = ?)'
    : '';

  // Empty query returns recent notes
  if (!trimmed) {
    const sql = normTag
      ? `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt, n.updated_at,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
         FROM notes n
         WHERE EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_path_key = n.path_key AND nt.tag = ?)
         ORDER BY n.updated_at DESC LIMIT ?`
      : `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt, n.updated_at,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
         FROM notes n
         ORDER BY n.updated_at DESC LIMIT ?`;
    const rows = (normTag ? db.prepare(sql).all(normTag, limit) : db.prepare(sql).all(limit)) as Array<{
      path_key: string;
      rel_path: string;
      folder: string;
      title: string;
      excerpt: string;
      updated_at: string;
      bl: number;
    }>;
    const tagMap = getTagsForNotes(
      db,
      rows.map((r) => r.path_key),
    );
    for (const r of rows) {
      hits.push({
        kind: 'note',
        pathKey: r.path_key,
        relPath: r.rel_path,
        folder: r.folder,
        title: r.title,
        snippetHtml: escapeHtml(r.excerpt),
        score: 1,
        tags: tagMap.get(r.path_key) ?? [],
        backlinkCount: r.bl,
        updatedAt: r.updated_at,
      });
    }
    return hits.slice(0, limit);
  }

  const noteHitsMap = new Map<string, { row: RawNoteHit; legCount: number }>();
  const recordHit = (r: RawNoteHit, legBonus = 0) => {
    const existing = noteHitsMap.get(r.path_key);
    if (existing) {
      existing.row.score += r.score + legBonus;
      existing.legCount += 1;
      if (!existing.row.snippet.includes('<mark>') && r.snippet.includes('<mark>')) {
        existing.row.snippet = r.snippet;
      }
    } else {
      noteHitsMap.set(r.path_key, { row: { ...r }, legCount: 1 });
    }
  };

  const runLikeSearch = (term: string, boostOnMulti = 0) => {
    const like = `%${escapeSqlLike(term)}%`;
    const params: unknown[] = [like, like, like];
    if (normTag) params.push(normTag);
    params.push(limit);
    const rows = db
      .prepare(
        `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt AS snippet, n.updated_at,
                CASE WHEN n.title LIKE ? ESCAPE '\\' THEN 20 ELSE 10 END AS score,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
         FROM notes n
         WHERE (n.title LIKE ? ESCAPE '\\' OR EXISTS (
           SELECT 1 FROM note_blocks nb WHERE nb.note_path_key = n.path_key AND nb.plain_text LIKE ? ESCAPE '\\'
         ))${tagClause}
         ORDER BY score DESC, n.updated_at DESC
         LIMIT ?`,
      )
      .all(...params) as RawNoteHit[];
    const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    for (const r of rows) {
      r.snippet = r.snippet.replace(re, (m) => `<mark>${m}</mark>`);
      recordHit(r, boostOnMulti);
    }
  };

  const runCjkTrigramSearch = (term: string, boostOnMulti = 0): number => {
    const escaped = `"${term.replace(/"/g, '""')}"`;
    const params: unknown[] = [escaped];
    if (normTag) params.push(normTag);
    params.push(limit);
    try {
      const rows = db
        .prepare(
          `SELECT n.path_key, n.rel_path, n.folder, n.title, n.updated_at,
                  snippet(notes_fts_cjk, 2, '<mark>', '</mark>', '…', 20) AS snippet,
                  -bm25(notes_fts_cjk, 0, 5.0, 1.0) AS score,
                  (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
           FROM notes_fts_cjk
           JOIN notes n ON n.path_key = notes_fts_cjk.path_key
           WHERE notes_fts_cjk MATCH ?${tagClause}
           ORDER BY score DESC
           LIMIT ?`,
        )
        .all(...params) as RawNoteHit[];
      for (const r of rows) recordHit(r, boostOnMulti);
      return rows.length;
    } catch {
      return 0;
    }
  };

  const runLatinFtsSearch = (term: string, boostOnMulti = 0): number => {
    const ftsQuery = buildFtsQuery(term);
    if (!ftsQuery) return 0;
    const params: unknown[] = [ftsQuery];
    if (normTag) params.push(normTag);
    params.push(limit);
    try {
      const rows = db
        .prepare(
          `SELECT n.path_key, n.rel_path, n.folder, n.title, n.updated_at,
                  snippet(notes_fts, 5, '<mark>', '</mark>', '…', 24) AS snippet,
                  -bm25(notes_fts, 0, 6.0, 4.0, 3.0, 2.5, 1.0) AS score,
                  (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
           FROM notes_fts
           JOIN notes n ON n.path_key = notes_fts.path_key
           WHERE notes_fts MATCH ?${tagClause}
           ORDER BY score DESC
           LIMIT ?`,
        )
        .all(...params) as RawNoteHit[];
      for (const r of rows) recordHit(r, boostOnMulti);
      return rows.length;
    } catch {
      return 0;
    }
  };

  if (hasCJK(trimmed)) {
    const cjkRuns = trimmed.match(CJK_RUN_RE) ?? [];
    const latinPart = trimmed.replace(CJK_RUN_RE, ' ').trim();
    const isMixed = cjkRuns.length > 0 && latinPart.length > 0;

    if (isMixed) {
      for (const run of cjkRuns) {
        if (isShortCJKQuery(run)) {
          runLikeSearch(run, 50);
        } else {
          const count = runCjkTrigramSearch(run, 50);
          if (count === 0) runLikeSearch(run, 50);
        }
      }
      runLatinFtsSearch(latinPart, 50);
    } else if (isShortCJKQuery(trimmed)) {
      runLikeSearch(trimmed);
    } else {
      const count = runCjkTrigramSearch(trimmed);
      if (count === 0) {
        runLikeSearch(trimmed);
      }
    }
  } else {
    runLatinFtsSearch(trimmed);
  }

  const rankedNotes = Array.from(noteHitsMap.values())
    .sort((a, b) => b.legCount - a.legCount || b.row.score - a.row.score)
    .slice(0, limit);

  const tagMap = getTagsForNotes(
    db,
    rankedNotes.map((n) => n.row.path_key),
  );

  for (const { row: r } of rankedNotes) {
    hits.push({
      kind: 'note',
      pathKey: r.path_key,
      relPath: r.rel_path,
      folder: r.folder,
      title: r.title,
      snippetHtml: sanitizeSnippet(r.snippet || r.title),
      score: r.score,
      tags: tagMap.get(r.path_key) ?? [],
      backlinkCount: r.bl,
      updatedAt: r.updated_at,
    });
  }

  return hits.slice(0, limit);
}

export function getNoteTags(db: Database.Database, pathKey: string): string[] {
  const rows = db
    .prepare('SELECT DISTINCT tag FROM note_tags WHERE note_path_key = ? ORDER BY tag')
    .all(pathKey) as Array<{ tag: string }>;
  return rows.map((r) => r.tag);
}
