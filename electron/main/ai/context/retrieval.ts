import type Database from 'better-sqlite3';
import { isShortCJKQuery } from '@shared/text/cjk';
import type { InMemoryVectorStore } from '../../index/vectorStore';
import { escapeSqlLike } from '../../util/sql';

const CJK_RUN_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g;

export interface RetrievedChunk {
  chunkId: string;
  notePathKey: string;
  noteRelPath: string;
  noteTitle: string;
  headingPath: string;
  blockIds: string[];
  text: string;
  score: number;
}

export function reciprocalRankFusion(
  lexicalIds: string[],
  vectorIds: string[],
  k = 60,
): Map<string, number> {
  const scores = new Map<string, number>();
  lexicalIds.forEach((id, rank) => {
    scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
  });
  vectorIds.forEach((id, rank) => {
    scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
  });
  return scores;
}

function lexicalSimilarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const setB = new Set(b.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter++;
  return inter / (setA.size + setB.size - inter);
}

export function retrieveHybridChunks(
  db: Database.Database,
  vectors: InMemoryVectorStore,
  opts: {
    query: string;
    queryVector?: Float32Array | null;
    allowedNotes?: Set<string>;
    excludePrivate?: boolean;
    limit?: number;
    maxPerNote?: number;
  },
): RetrievedChunk[] {
  const limit = opts.limit ?? 10;
  const maxPerNote = opts.maxPerNote ?? 3;
  const trimmed = opts.query.trim();

  // 1. Lexical BM25 leg (supports Latin, CJK, and mixed CJK+Latin queries)
  const latinIds: string[] = [];
  const cjkIds: string[] = [];
  const seenCjk = new Set<string>();

  if (trimmed) {
    const cjkRuns = trimmed.match(CJK_RUN_RE) ?? [];
    const latinPart = trimmed.replace(CJK_RUN_RE, ' ').trim();

    if (cjkRuns.length > 0) {
      for (const run of cjkRuns) {
        if (!isShortCJKQuery(run)) {
          try {
            const rows = db
              .prepare(
                `SELECT chunk_id, note_path_key FROM chunks_fts_cjk
                 WHERE chunks_fts_cjk MATCH ?
                 ORDER BY bm25(chunks_fts_cjk)
                 LIMIT 40`,
              )
              .all(`"${run.replace(/"/g, '""')}"`) as Array<{ chunk_id: string; note_path_key: string }>;
            for (const r of rows) {
              if (opts.allowedNotes && !opts.allowedNotes.has(r.note_path_key)) continue;
              if (!seenCjk.has(r.chunk_id)) {
                seenCjk.add(r.chunk_id);
                cjkIds.push(r.chunk_id);
              }
            }
          } catch {
            // fallback to LIKE below
          }
        }
        if (cjkIds.length === 0 || isShortCJKQuery(run)) {
          const runLike = `%${escapeSqlLike(run)}%`;
          const likeRows = db
            .prepare(
              `SELECT rc.chunk_id, rc.note_path_key FROM rag_chunks rc
               JOIN notes n ON n.path_key = rc.note_path_key
               WHERE rc.text LIKE ? ESCAPE '\\' OR n.title LIKE ? ESCAPE '\\'
               LIMIT 30`,
            )
            .all(runLike, runLike) as Array<{ chunk_id: string; note_path_key: string }>;
          for (const r of likeRows) {
            if (opts.allowedNotes && !opts.allowedNotes.has(r.note_path_key)) continue;
            if (!seenCjk.has(r.chunk_id)) {
              seenCjk.add(r.chunk_id);
              cjkIds.push(r.chunk_id);
            }
          }
        }
      }
    }

    if (latinPart) {
      const tokens = latinPart
        .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2);
      if (tokens.length > 0) {
        const fts = tokens.map((t) => `"${t}"*`).join(' OR ');
        try {
          const rows = db
            .prepare(
              `SELECT chunk_id, note_path_key FROM chunks_fts
               WHERE chunks_fts MATCH ?
               ORDER BY bm25(chunks_fts, 0, 0, 2.5, 1.0)
               LIMIT 40`,
            )
            .all(fts) as Array<{ chunk_id: string; note_path_key: string }>;
          for (const r of rows) {
            if (opts.allowedNotes && !opts.allowedNotes.has(r.note_path_key)) continue;
            latinIds.push(r.chunk_id);
          }
        } catch {
          // ignore
        }
      }
    }
  }

  let lexicalIds: string[];
  if (latinIds.length > 0 && cjkIds.length > 0) {
    const lexFusion = reciprocalRankFusion(latinIds, cjkIds, 60);
    lexicalIds = Array.from(lexFusion.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
      .map(([id]) => id);
  } else {
    lexicalIds = cjkIds.length > 0 ? cjkIds : latinIds;
  }

  if (trimmed && lexicalIds.length === 0) {
    const trimmedLike = `%${escapeSqlLike(trimmed.slice(0, 40))}%`;
    const likeRows = db
      .prepare(
        `SELECT rc.chunk_id, rc.note_path_key FROM rag_chunks rc
         JOIN notes n ON n.path_key = rc.note_path_key
         WHERE rc.text LIKE ? ESCAPE '\\' OR n.title LIKE ? ESCAPE '\\'
         LIMIT 30`,
      )
      .all(trimmedLike, trimmedLike) as Array<{
      chunk_id: string;
      note_path_key: string;
    }>;
    for (const r of likeRows) {
      if (opts.allowedNotes && !opts.allowedNotes.has(r.note_path_key)) continue;
      lexicalIds.push(r.chunk_id);
    }
  }

  // 2. Vector leg (if embedding query available)
  const vectorIds = opts.queryVector
    ? vectors.searchTopK(opts.queryVector, 40, opts.allowedNotes).map((v) => v.chunkId)
    : [];

  // 3. Fuse via RRF(k=60)
  const fusedScores = reciprocalRankFusion(lexicalIds, vectorIds, 60);

  // If query yielded zero hits, fall back to top recent chunks inside allowedNotes
  if (fusedScores.size === 0) {
    const fallbackRows = db
      .prepare(
        `SELECT rc.chunk_id, rc.note_path_key FROM rag_chunks rc
         JOIN notes n ON n.path_key = rc.note_path_key
         WHERE (? = 0 OR n.is_private = 0)
         ORDER BY n.updated_at DESC LIMIT 20`,
      )
      .all(opts.excludePrivate ? 1 : 0) as Array<{ chunk_id: string; note_path_key: string }>;
    fallbackRows.forEach((r, idx) => {
      if (opts.allowedNotes && !opts.allowedNotes.has(r.note_path_key)) return;
      fusedScores.set(r.chunk_id, 1 / (60 + idx + 1));
    });
  }

  const candidateIds = Array.from(fusedScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([id]) => id);

  if (candidateIds.length === 0) return [];

  const placeholders = candidateIds.map(() => '?').join(',');
  const chunkRows = db
    .prepare(
      `SELECT rc.chunk_id, rc.note_path_key, rc.heading_path, rc.block_ids_json, rc.text,
              n.rel_path, n.title, n.is_private
       FROM rag_chunks rc
       JOIN notes n ON n.path_key = rc.note_path_key
       WHERE rc.chunk_id IN (${placeholders})`,
    )
    .all(...candidateIds) as Array<{
    chunk_id: string;
    note_path_key: string;
    heading_path: string;
    block_ids_json: string;
    text: string;
    rel_path: string;
    title: string;
    is_private: number;
  }>;

  const rowMap = new Map(chunkRows.map((r) => [r.chunk_id, r]));
  const candidates: RetrievedChunk[] = [];
  for (const id of candidateIds) {
    const r = rowMap.get(id);
    if (!r) continue;
    if (opts.excludePrivate && r.is_private === 1) continue;
    let blockIds: string[] = [];
    try {
      blockIds = JSON.parse(r.block_ids_json) as string[];
    } catch {
      blockIds = [];
    }
    candidates.push({
      chunkId: r.chunk_id,
      notePathKey: r.note_path_key,
      noteRelPath: r.rel_path,
      noteTitle: r.title,
      headingPath: r.heading_path,
      blockIds,
      text: r.text,
      score: fusedScores.get(id) ?? 0,
    });
  }

  // 4. MMR diversity selection with hard per-note cap
  const selected: RetrievedChunk[] = [];
  const perNote = new Map<string, number>();
  const remaining = [...candidates];

  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      if ((perNote.get(cand.notePathKey) ?? 0) >= maxPerNote) continue;
      let maxSim = 0;
      for (const s of selected) {
        const sim = lexicalSimilarity(cand.text, s.text);
        if (sim > maxSim) maxSim = sim;
      }
      const mmr = 0.72 * cand.score - 0.28 * maxSim * 0.02;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    if (!chosen || (perNote.get(chosen.notePathKey) ?? 0) >= maxPerNote) break;
    selected.push(chosen);
    perNote.set(chosen.notePathKey, (perNote.get(chosen.notePathKey) ?? 0) + 1);
  }

  return selected;
}
