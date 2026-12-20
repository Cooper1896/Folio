import type Database from 'better-sqlite3';
import { cosineSimilarity } from './vectorStore';

function tokenizeForSimilarity(text: string): Set<string> {
  const cleaned = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const tokens = new Set<string>();
  for (const t of cleaned.split(/\s+/)) {
    if (t.length >= 3) tokens.add(t);
  }
  // Add CJK 2-grams
  const cjk = text.match(/[\u3400-\u9fff]{2,}/g) ?? [];
  for (const run of cjk) {
    for (let i = 0; i < run.length - 1; i++) tokens.add(run.slice(i, i + 2));
  }
  return tokens;
}

const STOP_TAGS = new Set(['daily', 'roadmap']);

export function recomputeSemanticEdges(db: Database.Database, modelKey?: string | null): number {
  const notes = db
    .prepare('SELECT path_key, title, excerpt FROM notes WHERE is_daily = 0')
    .all() as Array<{ path_key: string; title: string; excerpt: string }>;

  if (notes.length < 2) {
    db.prepare('DELETE FROM semantic_edges').run();
    return 0;
  }

  // Explicit wiki-link pairs (skip recommending already-linked notes)
  const linkedPairs = new Set<string>();
  const linkRows = db
    .prepare('SELECT source_path_key, resolved_path_key FROM wiki_links WHERE resolved_path_key IS NOT NULL')
    .all() as Array<{ source_path_key: string; resolved_path_key: string }>;
  for (const l of linkRows) {
    linkedPairs.add(`${l.source_path_key}\0${l.resolved_path_key}`);
    linkedPairs.add(`${l.resolved_path_key}\0${l.source_path_key}`);
  }

  const now = Date.now();
  const edges: Array<{ source: string; target: string; score: number; method: 'vector' | 'bm25' }> = [];

  if (modelKey) {
    const embRows = db
      .prepare('SELECT note_path_key, dims, vector_f32 FROM note_embeddings WHERE model_key = ?')
      .all(modelKey) as Array<{ note_path_key: string; dims: number; vector_f32: Buffer }>;
    const embMap = new Map<string, Float32Array>();
    for (const r of embRows) {
      if (r.vector_f32.byteLength === r.dims * 4) {
        embMap.set(r.note_path_key, new Float32Array(r.vector_f32.buffer, r.vector_f32.byteOffset, r.dims));
      }
    }

    if (embMap.size >= 2) {
      for (let i = 0; i < notes.length; i++) {
        const a = notes[i].path_key;
        const va = embMap.get(a);
        if (!va) continue;
        const candidates: Array<{ target: string; score: number }> = [];
        for (let j = i + 1; j < notes.length; j++) {
          const b = notes[j].path_key;
          if (linkedPairs.has(`${a}\0${b}`)) continue;
          const vb = embMap.get(b);
          if (!vb) continue;
          const sim = cosineSimilarity(va, vb);
          if (sim >= 0.72) candidates.push({ target: b, score: sim });
        }
        candidates.sort((x, y) => y.score - x.score);
        for (const c of candidates.slice(0, 3)) {
          edges.push({ source: a, target: c.target, score: c.score, method: 'vector' });
        }
      }
    }
  }

  // BM25 / lexical fallback when no vector edges were produced
  if (edges.length === 0) {
    const tagMap = new Map<string, Set<string>>();
    const allTags = db.prepare('SELECT note_path_key, tag FROM note_tags').all() as Array<{
      note_path_key: string;
      tag: string;
    }>;
    for (const t of allTags) {
      if (STOP_TAGS.has(t.tag)) continue;
      const set = tagMap.get(t.note_path_key) ?? new Set<string>();
      set.add(t.tag);
      tagMap.set(t.note_path_key, set);
    }

    const tokenMap = new Map<string, Set<string>>();
    for (const n of notes) {
      tokenMap.set(n.path_key, tokenizeForSimilarity(`${n.title} ${n.excerpt}`));
    }

    for (let i = 0; i < notes.length; i++) {
      const a = notes[i].path_key;
      const ta = tokenMap.get(a) ?? new Set();
      const ga = tagMap.get(a) ?? new Set();
      const candidates: Array<{ target: string; score: number }> = [];
      for (let j = i + 1; j < notes.length; j++) {
        const b = notes[j].path_key;
        if (linkedPairs.has(`${a}\0${b}`)) continue;
        const tb = tokenMap.get(b) ?? new Set();
        const gb = tagMap.get(b) ?? new Set();

        let sharedTokens = 0;
        for (const tok of ta) if (tb.has(tok)) sharedTokens++;
        let sharedTags = 0;
        for (const tg of ga) if (gb.has(tg)) sharedTags++;

        const unionSize = Math.max(1, ta.size + tb.size - sharedTokens);
        const tagBoost = sharedTags * 0.16;
        const score = Math.min(0.99, (sharedTokens / unionSize) * 1.4 + tagBoost);
        if (score >= 0.22 && (sharedTags >= 1 || sharedTokens >= 3)) {
          candidates.push({ target: b, score });
        }
      }
      candidates.sort((x, y) => y.score - x.score);
      for (const c of candidates.slice(0, 2)) {
        edges.push({ source: a, target: c.target, score: Number(c.score.toFixed(3)), method: 'bm25' });
      }
    }
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM semantic_edges').run();
    const ins = db.prepare(
      'INSERT INTO semantic_edges (source_path_key, target_path_key, score, method, updated_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const e of edges) {
      ins.run(e.source, e.target, e.score, e.method, now);
    }
  });
  tx();
  return edges.length;
}
