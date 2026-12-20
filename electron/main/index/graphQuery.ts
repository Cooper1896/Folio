import type Database from 'better-sqlite3';
import type { GraphEdge, GraphNode, GraphSnapshot } from '@shared/types/index';
import { STATUS_TONE_MAP } from '@shared/constants';
import { getTagsForNotes } from './search';

function resolveStatusTone(isPinned: number, frontmatterJson: string): GraphNode['statusTone'] {
  if (isPinned) return 'error';
  try {
    const fm = JSON.parse(frontmatterJson) as { status?: string };
    if (typeof fm.status === 'string') {
      return STATUS_TONE_MAP[fm.status.toLowerCase()] ?? 'primary';
    }
  } catch {
    return 'neutral';
  }
  return 'neutral';
}

export function buildGlobalGraph(
  db: Database.Database,
  opts: { query?: string; tags?: string[]; includeSemantic: boolean; includeOrphans: boolean },
): GraphSnapshot {
  const noteRows = db
    .prepare(
      `SELECT path_key, rel_path, folder, title, excerpt, frontmatter_json, is_pinned, is_daily
       FROM notes ORDER BY updated_at DESC`,
    )
    .all() as Array<{
    path_key: string;
    rel_path: string;
    folder: string;
    title: string;
    excerpt: string;
    frontmatter_json: string;
    is_pinned: number;
    is_daily: number;
  }>;

  // Pre-fetch all note_tags in bulk instead of N+1 queries
  const tagMap = new Map<string, string[]>();
  const allTagRows = db
    .prepare('SELECT DISTINCT note_path_key, tag FROM note_tags ORDER BY tag')
    .all() as Array<{ note_path_key: string; tag: string }>;
  for (const tr of allTagRows) {
    let arr = tagMap.get(tr.note_path_key);
    if (!arr) {
      arr = [];
      tagMap.set(tr.note_path_key, arr);
    }
    arr.push(tr.tag);
  }

  const qLower = (opts.query ?? '').trim().toLowerCase();
  const filterTags = (opts.tags ?? []).map((t) => t.replace(/^#/, '').toLowerCase());

  const nodeMap = new Map<string, GraphNode>();
  for (const r of noteRows) {
    const tags = tagMap.get(r.path_key) ?? [];
    if (qLower && !r.title.toLowerCase().includes(qLower) && !tags.some((t) => t.includes(qLower))) {
      continue;
    }
    if (filterTags.length > 0 && !filterTags.every((ft) => tags.includes(ft))) {
      continue;
    }

    nodeMap.set(r.path_key, {
      pathKey: r.path_key,
      relPath: r.rel_path,
      title: r.title,
      folder: r.folder,
      tags,
      excerpt: r.excerpt,
      degree: 0,
      aiLinkCount: 0,
      isPinned: r.is_pinned === 1,
      isDaily: r.is_daily === 1,
      isOrphan: true,
      statusTone: resolveStatusTone(r.is_pinned, r.frontmatter_json),
    });
  }

  const edges: GraphEdge[] = [];
  const wikiSeen = new Set<string>();
  const wikiRows = db
    .prepare(
      'SELECT DISTINCT source_path_key, resolved_path_key FROM wiki_links WHERE resolved_path_key IS NOT NULL AND is_embed = 0',
    )
    .all() as Array<{ source_path_key: string; resolved_path_key: string }>;

  for (const w of wikiRows) {
    if (w.source_path_key === w.resolved_path_key) continue;
    const src = nodeMap.get(w.source_path_key);
    const dst = nodeMap.get(w.resolved_path_key);
    if (!src || !dst) continue;
    const key = [w.source_path_key, w.resolved_path_key].sort().join('\0');
    if (wikiSeen.has(key)) continue;
    wikiSeen.add(key);
    src.degree++;
    dst.degree++;
    src.isOrphan = false;
    dst.isOrphan = false;
    edges.push({ source: w.source_path_key, target: w.resolved_path_key, kind: 'wiki', weight: 1 });
  }

  if (opts.includeSemantic) {
    const semRows = db
      .prepare('SELECT source_path_key, target_path_key, score FROM semantic_edges')
      .all() as Array<{ source_path_key: string; target_path_key: string; score: number }>;
    for (const s of semRows) {
      const src = nodeMap.get(s.source_path_key);
      const dst = nodeMap.get(s.target_path_key);
      if (!src || !dst) continue;
      const key = [s.source_path_key, s.target_path_key].sort().join('\0');
      if (wikiSeen.has(key)) continue;
      src.aiLinkCount++;
      dst.aiLinkCount++;
      edges.push({ source: s.source_path_key, target: s.target_path_key, kind: 'semantic', weight: s.score });
    }
  }

  let nodes = Array.from(nodeMap.values());
  if (!opts.includeOrphans) {
    nodes = nodes.filter((n) => !n.isOrphan || n.aiLinkCount > 0 || n.isPinned);
  }
  const finalSet = new Set(nodes.map((n) => n.pathKey));
  const finalEdges = edges.filter((e) => finalSet.has(e.source) && finalSet.has(e.target));

  return { nodes, edges: finalEdges };
}

export function buildLocalGraph(db: Database.Database, centerPathKey: string, includeSemantic = true): GraphSnapshot {
  const neighborKeys = new Set<string>([centerPathKey]);

  const directWiki = db
    .prepare(
      `SELECT DISTINCT source_path_key, resolved_path_key
       FROM wiki_links
       WHERE resolved_path_key IS NOT NULL AND is_embed = 0
         AND source_path_key != resolved_path_key
         AND (source_path_key = ? OR resolved_path_key = ?)`,
    )
    .all(centerPathKey, centerPathKey) as Array<{ source_path_key: string; resolved_path_key: string }>;

  for (const w of directWiki) {
    neighborKeys.add(w.source_path_key);
    neighborKeys.add(w.resolved_path_key);
  }

  if (includeSemantic) {
    const directSem = db
      .prepare(
        `SELECT source_path_key, target_path_key
         FROM semantic_edges
         WHERE source_path_key = ? OR target_path_key = ?`,
      )
      .all(centerPathKey, centerPathKey) as Array<{ source_path_key: string; target_path_key: string }>;
    for (const s of directSem) {
      neighborKeys.add(s.source_path_key);
      neighborKeys.add(s.target_path_key);
    }
  }

  const keys = Array.from(neighborKeys);
  const placeholders = keys.map(() => '?').join(',');

  const noteRows = db
    .prepare(
      `SELECT path_key, rel_path, folder, title, excerpt, frontmatter_json, is_pinned, is_daily
       FROM notes
       WHERE path_key IN (${placeholders})`,
    )
    .all(...keys) as Array<{
    path_key: string;
    rel_path: string;
    folder: string;
    title: string;
    excerpt: string;
    frontmatter_json: string;
    is_pinned: number;
    is_daily: number;
  }>;

  if (noteRows.length === 0) {
    return { nodes: [], edges: [] };
  }

  const tagMap = getTagsForNotes(
    db,
    noteRows.map((r) => r.path_key),
  );

  const nodeMap = new Map<string, GraphNode>();
  for (const r of noteRows) {
    nodeMap.set(r.path_key, {
      pathKey: r.path_key,
      relPath: r.rel_path,
      title: r.title,
      folder: r.folder,
      tags: tagMap.get(r.path_key) ?? [],
      excerpt: r.excerpt,
      degree: 0,
      aiLinkCount: 0,
      isPinned: r.is_pinned === 1,
      isDaily: r.is_daily === 1,
      isOrphan: true,
      statusTone: resolveStatusTone(r.is_pinned, r.frontmatter_json),
    });
  }

  const edges: GraphEdge[] = [];
  const wikiSeen = new Set<string>();
  const subWikiRows = db
    .prepare(
      `SELECT DISTINCT source_path_key, resolved_path_key
       FROM wiki_links
       WHERE resolved_path_key IS NOT NULL AND is_embed = 0
         AND source_path_key IN (${placeholders})
         AND resolved_path_key IN (${placeholders})`,
    )
    .all(...keys, ...keys) as Array<{ source_path_key: string; resolved_path_key: string }>;

  for (const w of subWikiRows) {
    if (w.source_path_key === w.resolved_path_key) continue;
    const src = nodeMap.get(w.source_path_key);
    const dst = nodeMap.get(w.resolved_path_key);
    if (!src || !dst) continue;
    const key = [w.source_path_key, w.resolved_path_key].sort().join('\0');
    if (wikiSeen.has(key)) continue;
    wikiSeen.add(key);
    src.degree++;
    dst.degree++;
    src.isOrphan = false;
    dst.isOrphan = false;
    edges.push({ source: w.source_path_key, target: w.resolved_path_key, kind: 'wiki', weight: 1 });
  }

  if (includeSemantic) {
    const subSemRows = db
      .prepare(
        `SELECT source_path_key, target_path_key, score
         FROM semantic_edges
         WHERE source_path_key IN (${placeholders})
           AND target_path_key IN (${placeholders})`,
      )
      .all(...keys, ...keys) as Array<{ source_path_key: string; target_path_key: string; score: number }>;
    for (const s of subSemRows) {
      const src = nodeMap.get(s.source_path_key);
      const dst = nodeMap.get(s.target_path_key);
      if (!src || !dst) continue;
      const key = [s.source_path_key, s.target_path_key].sort().join('\0');
      if (wikiSeen.has(key)) continue;
      src.aiLinkCount++;
      dst.aiLinkCount++;
      edges.push({ source: s.source_path_key, target: s.target_path_key, kind: 'semantic', weight: s.score });
    }
  }

  return { nodes: Array.from(nodeMap.values()), edges };
}
