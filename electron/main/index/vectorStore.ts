import type Database from 'better-sqlite3';

export interface VectorSearchResult {
  chunkId: string;
  notePathKey: string;
  score: number;
}

export class InMemoryVectorStore {
  private modelKey: string | null = null;
  private dims = 0;
  private chunkIds: string[] = [];
  private noteKeys: string[] = [];
  private matrix: Float32Array = new Float32Array(0);

  loadFromDb(db: Database.Database, modelKey: string): number {
    const rows = db
      .prepare(
        `SELECT rc.chunk_id, rc.note_path_key, ce.dims, ce.vector_f32
         FROM rag_chunks rc
         JOIN chunk_embeddings ce ON ce.text_hash = rc.text_hash AND ce.model_key = ?`,
      )
      .all(modelKey) as Array<{
      chunk_id: string;
      note_path_key: string;
      dims: number;
      vector_f32: Buffer;
    }>;

    if (rows.length === 0) {
      this.clear();
      return 0;
    }

    const dims = rows[0].dims;
    const valid = rows.filter((r) => r.dims === dims && r.vector_f32.byteLength === dims * 4);
    const matrix = new Float32Array(valid.length * dims);
    const chunkIds: string[] = [];
    const noteKeys: string[] = [];

    for (let i = 0; i < valid.length; i++) {
      const r = valid[i];
      chunkIds.push(r.chunk_id);
      noteKeys.push(r.note_path_key);
      const vec = new Float32Array(
        r.vector_f32.buffer,
        r.vector_f32.byteOffset,
        dims,
      );
      matrix.set(vec, i * dims);
    }

    this.modelKey = modelKey;
    this.dims = dims;
    this.chunkIds = chunkIds;
    this.noteKeys = noteKeys;
    this.matrix = matrix;
    return valid.length;
  }

  clear(): void {
    this.modelKey = null;
    this.dims = 0;
    this.chunkIds = [];
    this.noteKeys = [];
    this.matrix = new Float32Array(0);
  }

  getModelKey(): string | null {
    return this.modelKey;
  }

  size(): number {
    return this.chunkIds.length;
  }

  searchTopK(queryVec: Float32Array, k: number, allowedNotes?: Set<string>): VectorSearchResult[] {
    if (this.dims === 0 || queryVec.length !== this.dims) return [];
    const results: VectorSearchResult[] = [];
    const count = this.chunkIds.length;
    const dims = this.dims;
    const mat = this.matrix;

    for (let i = 0; i < count; i++) {
      const noteKey = this.noteKeys[i];
      if (allowedNotes && !allowedNotes.has(noteKey)) continue;
      let dot = 0;
      const offset = i * dims;
      for (let j = 0; j < dims; j++) {
        dot += mat[offset + j] * queryVec[j];
      }
      results.push({
        chunkId: this.chunkIds[i],
        notePathKey: noteKey,
        score: dot,
      });
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, k);
  }
}

export function normalizeL2(vec: number[]): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}
