import type Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type {
  BacklinkItem,
  GraphSnapshot,
  NoteContextPayload,
  NoteSummary,
  OutlineHeading,
  SearchHit,
  UnlinkedMention,
} from '@shared/types/index';
import type { Citation } from '@shared/types/ai';
import type { CloudProvider } from '@shared/types/vault';
import { addDaysIso } from '@shared/dates';
import { openReadDatabase } from './connection';
import { resolveTargetPathKey } from './linkResolver';
import { getNoteTags, getTagsForNotes, searchVault } from './search';
import { buildGlobalGraph, buildLocalGraph } from './graphQuery';
import { InMemoryVectorStore } from './vectorStore';
import { IndexerEngine } from './indexerEngine';
import type {
  IndexProgressInfo,
  WorkerInboundMessage,
  WorkerRpcMap,
  WorkerRpcMethod,
  WorkerRpcRequest,
} from './rpc';
import { getFolder, toPathKey } from '../vault/paths';
import { sha256Hex } from '../util/hash';
import { createLogger } from '../util/logger';
import { escapeSqlLike } from '../util/sql';

const log = createLogger('IndexClient');

export type { IndexProgressInfo };

export interface IndexClientOptions {
  directInProcess?: boolean;
  workerPath?: string;
}

function getModuleDir(): string {
  if (typeof __dirname !== 'undefined') return __dirname;
  return path.dirname(fileURLToPath(import.meta.url));
}

function resolveWorkerScriptPath(override?: string): string {
  const candidates = [
    override,
    path.join(getModuleDir(), 'indexer.worker.js'),
    path.resolve(process.cwd(), 'out/main/indexer.worker.js'),
    path.resolve(getModuleDir(), '../../../out/main/indexer.worker.js'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Compiled indexer worker not found. Checked: ${candidates.join(', ')}`);
}

export class IndexClient {
  private readDb: Database.Database | null = null;
  private dbPath: string | null = null;
  private vaultRoot: string | null = null;
  private worker: Worker | null = null;
  private directEngine: IndexerEngine | null = null;
  private nextRpcId = 1;
  private pendingRpcs = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  readonly vectors = new InMemoryVectorStore();
  private onProgress?: (info: IndexProgressInfo) => void;

  constructor(private readonly options: IndexClientOptions = {}) {}

  setProgressListener(fn: (info: IndexProgressInfo) => void): void {
    this.onProgress = fn;
    if (this.directEngine) {
      this.directEngine.setProgressListener(fn);
    }
  }

  private callRpc<M extends WorkerRpcMethod>(
    method: M,
    params: WorkerRpcMap[M]['req'],
  ): Promise<WorkerRpcMap[M]['res']> {
    if (this.directEngine) {
      return this.directEngine.dispatch(method, params);
    }
    const worker = this.worker;
    if (!worker) {
      return Promise.reject(new Error('Indexer worker not running'));
    }
    const id = this.nextRpcId++;
    return new Promise<WorkerRpcMap[M]['res']>((resolve, reject) => {
      this.pendingRpcs.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
      });
      const req: WorkerRpcRequest<M> = { id, method, params };
      worker.postMessage(req);
    });
  }

  private spawnWorker(): Worker {
    const scriptPath = resolveWorkerScriptPath(this.options.workerPath);
    const worker = new Worker(scriptPath);

    worker.on('message', (msg: WorkerInboundMessage) => {
      if (!msg || typeof msg !== 'object') return;
      if ('event' in msg && msg.event === 'progress') {
        this.onProgress?.(msg.payload);
        return;
      }
      if ('id' in msg) {
        const pending = this.pendingRpcs.get(msg.id);
        if (!pending) return;
        this.pendingRpcs.delete(msg.id);
        if (msg.ok) {
          pending.resolve(msg.data);
        } else {
          pending.reject(new Error(msg.error));
        }
      }
    });

    worker.on('error', (err) => {
      log.error('Indexer worker error:', err);
      const error = err instanceof Error ? err : new Error(String(err));
      for (const pending of this.pendingRpcs.values()) {
        pending.reject(error);
      }
      this.pendingRpcs.clear();
    });

    worker.on('exit', (code) => {
      if (this.worker === worker) {
        this.worker = null;
        if (code !== 0) {
          const error = new Error(`Indexer worker exited unexpectedly with code ${code}`);
          for (const pending of this.pendingRpcs.values()) {
            pending.reject(error);
          }
          this.pendingRpcs.clear();
        }
      }
    });

    return worker;
  }

  async open(
    vaultRoot: string,
    dbPath: string,
    privateFolders: string[] = [],
    cloudProvider: CloudProvider | null = null,
    embedModelKey?: string | null,
  ): Promise<{ rebuilt: boolean }> {
    await this.close();
    this.vaultRoot = vaultRoot;
    this.dbPath = dbPath;

    if (this.options.directInProcess) {
      this.directEngine = new IndexerEngine();
      if (this.onProgress) this.directEngine.setProgressListener(this.onProgress);
    } else {
      this.worker = this.spawnWorker();
    }

    const { rebuilt } = await this.callRpc('open', {
      vaultRoot,
      dbPath,
      privateFolders,
      cloudProvider,
    });

    this.readDb = openReadDatabase(dbPath);
    if (embedModelKey) {
      this.loadVectors(embedModelKey);
    }
    return { rebuilt };
  }

  async close(): Promise<void> {
    this.vectors.clear();
    if (this.readDb) {
      try {
        this.readDb.close();
      } catch {
        // ignore
      }
      this.readDb = null;
    }

    if (this.worker) {
      const worker = this.worker;
      this.worker = null;
      try {
        const id = this.nextRpcId++;
        const closePromise = new Promise<void>((resolve, reject) => {
          this.pendingRpcs.set(id, {
            resolve: () => resolve(),
            reject,
          });
          worker.postMessage({ id, method: 'close', params: undefined } satisfies WorkerRpcRequest<'close'>);
        });
        await Promise.race([closePromise, new Promise<void>((r) => setTimeout(r, 1000))]);
      } catch {
        // ignore close RPC failure during shutdown
      }
      for (const pending of this.pendingRpcs.values()) {
        pending.reject(new Error('IndexClient closed'));
      }
      this.pendingRpcs.clear();
      try {
        await worker.terminate();
      } catch {
        // ignore
      }
    }

    if (this.directEngine) {
      this.directEngine.close();
      this.directEngine = null;
    }

    this.dbPath = null;
    this.vaultRoot = null;
  }

  dispose(): Promise<void> {
    return this.close();
  }

  loadVectors(modelKey: string): number {
    if (!this.readDb) return 0;
    return this.vectors.loadFromDb(this.readDb, modelKey);
  }

  getWriteDb(): Database.Database {
    if (this.directEngine) {
      return this.directEngine.getWriteDb();
    }
    throw new Error('Write SQLite connection is isolated in indexer.worker');
  }

  getReadDb(): Database.Database {
    if (!this.readDb) throw new Error('Index database not open');
    return this.readDb;
  }

  isOpen(): boolean {
    return this.readDb !== null && (this.worker !== null || this.directEngine !== null);
  }

  getDbPath(): string | null {
    return this.dbPath;
  }

  getVaultRoot(): string | null {
    return this.vaultRoot;
  }

  async setPrivateFolders(folders: string[]): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('setPrivateFolders', { folders });
  }

  async reconcileAll(
    force = false,
    _onDatabaseFile?: (relPath: string, buf: Buffer, mtimeMs: number) => void,
  ): Promise<number> {
    if (!this.isOpen()) return 0;
    const res = await this.callRpc('reconcileAll', {
      force,
      modelKey: this.vectors.getModelKey(),
    });
    return res.indexedCount;
  }

  async indexSingleFile(
    relPath: string,
    buffer: Buffer,
    sizeBytes: number,
    mtimeMs: number,
    hasConflictSibling?: boolean,
  ): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('indexSingleFile', {
      relPath,
      buffer: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
      sizeBytes,
      mtimeMs,
      modelKey: this.vectors.getModelKey(),
      hasConflictSibling,
    });
  }

  async removeSingleFile(pathKey: string): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('removeSingleFile', {
      pathKey,
      modelKey: this.vectors.getModelKey(),
    });
  }

  async indexDatabaseFile(relPath: string, buffer: Buffer, mtimeMs: number): Promise<boolean> {
    if (!this.isOpen()) return false;
    return this.callRpc('indexDatabaseFile', {
      relPath,
      buffer: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
      mtimeMs,
    });
  }

  async removeDatabaseByPath(pathKey: string): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('removeDatabaseByPath', { pathKey });
  }

  async saveAiCache(
    dbId: string,
    notePathKey: string,
    columnId: string,
    sourceHash: string,
    valueText: string,
    modelKey: string,
  ): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('saveAiCache', {
      dbId,
      notePathKey,
      columnId,
      sourceHash,
      valueText,
      modelKey,
    });
  }

  async clearEmbeddings(modelKey: string): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('clearEmbeddings', { modelKey });
    if (this.vectors.getModelKey() === modelKey) {
      this.vectors.clear();
    }
  }

  async createThread(req: WorkerRpcMap['createThread']['req']): Promise<void> {
    await this.callRpc('createThread', req);
  }

  async updateAnchorState(anchorId: string, state: 'applied' | 'noted' | 'dismissed'): Promise<void> {
    await this.callRpc('updateAnchorState', { anchorId, state, now: Date.now() });
  }

  async insertUserAndAssistantMessages(req: WorkerRpcMap['insertUserAndAssistantMessages']['req']): Promise<void> {
    await this.callRpc('insertUserAndAssistantMessages', req);
  }

  async insertSpotlightAnchor(req: WorkerRpcMap['insertSpotlightAnchor']['req']): Promise<void> {
    await this.callRpc('insertSpotlightAnchor', req);
  }

  async finalizeAssistantMessage(req: WorkerRpcMap['finalizeAssistantMessage']['req']): Promise<void> {
    await this.callRpc('finalizeAssistantMessage', req);
  }

  async importAiThreadsBackup(
    entries: Array<{ table: 'ai_threads' | 'ai_messages' | 'spotlight_anchors'; row: Record<string, unknown> }>,
  ): Promise<void> {
    if (!this.isOpen() || entries.length === 0) return;
    await this.callRpc('importAiThreadsBackup', { entries });
  }

  getKnownHash(pathKey: string): string | null {
    if (!this.readDb) return null;
    const row = this.readDb.prepare('SELECT content_hash FROM notes WHERE path_key = ?').get(pathKey) as
      | { content_hash: string }
      | undefined;
    if (row) return row.content_hash;
    const dbRow = this.readDb.prepare('SELECT content_hash FROM databases WHERE path_key = ?').get(pathKey) as
      | { content_hash: string }
      | undefined;
    return dbRow?.content_hash ?? null;
  }

  getCounts(): { noteCount: number; databaseCount: number } {
    if (!this.readDb) return { noteCount: 0, databaseCount: 0 };
    const n = (this.readDb.prepare('SELECT count(*) AS c FROM notes').get() as { c: number }).c;
    const d = (this.readDb.prepare('SELECT count(*) AS c FROM databases').get() as { c: number }).c;
    return { noteCount: n, databaseCount: d };
  }

  listNotes(filter: { folder?: string; tag?: string; limit?: number } = {}): NoteSummary[] {
    if (!this.readDb) return [];
    const params: unknown[] = [];
    const clauses: string[] = [];
    if (filter.folder !== undefined && filter.folder !== '') {
      clauses.push("(n.folder = ? OR n.folder LIKE ? ESCAPE '\\')");
      params.push(filter.folder, `${escapeSqlLike(filter.folder)}/%`);
    }
    let join = '';
    if (filter.tag) {
      join = 'JOIN note_tags nt ON nt.note_path_key = n.path_key AND nt.tag = ?';
      params.unshift(filter.tag.replace(/^#/, '').toLowerCase());
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = filter.limit ?? 500;
    params.push(limit);

    const rows = this.readDb
      .prepare(
        `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt, n.updated_at, n.word_count,
                n.is_pinned, n.is_daily, n.daily_date,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
         FROM notes n ${join} ${where}
         ORDER BY n.is_pinned DESC, n.updated_at DESC
         LIMIT ?`,
      )
      .all(...params) as Array<{
      path_key: string;
      rel_path: string;
      folder: string;
      title: string;
      excerpt: string;
      updated_at: string;
      word_count: number;
      is_pinned: number;
      is_daily: number;
      daily_date: string | null;
      bl: number;
    }>;

    const tagMap = getTagsForNotes(
      this.readDb,
      rows.map((r) => r.path_key),
    );

    return rows.map((r) => ({
      pathKey: r.path_key,
      relPath: r.rel_path,
      folder: r.folder,
      title: r.title,
      excerpt: r.excerpt,
      tags: tagMap.get(r.path_key) ?? [],
      updatedAt: r.updated_at,
      wordCount: r.word_count,
      backlinkCount: r.bl,
      isPinned: r.is_pinned === 1,
      isDaily: r.is_daily === 1,
      dailyDate: r.daily_date,
    }));
  }

  listTags(): Array<{ tag: string; count: number }> {
    if (!this.readDb) return [];
    return this.readDb
      .prepare('SELECT tag, count(DISTINCT note_path_key) AS count FROM note_tags GROUP BY tag ORDER BY count DESC, tag ASC')
      .all() as Array<{ tag: string; count: number }>;
  }

  getNoteSummary(pathKey: string): NoteSummary | null {
    if (!this.readDb) return null;
    const r = this.readDb
      .prepare(
        `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt, n.updated_at, n.word_count,
                n.is_pinned, n.is_daily, n.daily_date,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
         FROM notes n WHERE n.path_key = ?`,
      )
      .get(pathKey) as
      | {
          path_key: string;
          rel_path: string;
          folder: string;
          title: string;
          excerpt: string;
          updated_at: string;
          word_count: number;
          is_pinned: number;
          is_daily: number;
          daily_date: string | null;
          bl: number;
        }
      | undefined;
    if (!r) return null;
    return {
      pathKey: r.path_key,
      relPath: r.rel_path,
      folder: r.folder,
      title: r.title,
      excerpt: r.excerpt,
      tags: getNoteTags(this.readDb, r.path_key),
      updatedAt: r.updated_at,
      wordCount: r.word_count,
      backlinkCount: r.bl,
      isPinned: r.is_pinned === 1,
      isDaily: r.is_daily === 1,
      dailyDate: r.daily_date,
    };
  }

  getNoteSummaries(pathKeys: string[]): Map<string, NoteSummary> {
    const result = new Map<string, NoteSummary>();
    if (!this.readDb || pathKeys.length === 0) return result;
    const unique = Array.from(new Set(pathKeys));
    const placeholders = unique.map(() => '?').join(',');
    const rows = this.readDb
      .prepare(
        `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt, n.updated_at, n.word_count,
                n.is_pinned, n.is_daily, n.daily_date,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key) AS bl
         FROM notes n WHERE n.path_key IN (${placeholders})`,
      )
      .all(...unique) as Array<{
      path_key: string;
      rel_path: string;
      folder: string;
      title: string;
      excerpt: string;
      updated_at: string;
      word_count: number;
      is_pinned: number;
      is_daily: number;
      daily_date: string | null;
      bl: number;
    }>;

    const tagMap = getTagsForNotes(
      this.readDb,
      rows.map((r) => r.path_key),
    );
    for (const r of rows) {
      result.set(r.path_key, {
        pathKey: r.path_key,
        relPath: r.rel_path,
        folder: r.folder,
        title: r.title,
        excerpt: r.excerpt,
        tags: tagMap.get(r.path_key) ?? [],
        updatedAt: r.updated_at,
        wordCount: r.word_count,
        backlinkCount: r.bl,
        isPinned: r.is_pinned === 1,
        isDaily: r.is_daily === 1,
        dailyDate: r.daily_date,
      });
    }
    return result;
  }

  getNoteContext(relPath: string, includeSemantic = true): NoteContextPayload {
    const pathKey = toPathKey(relPath);
    const db = this.getReadDb();
    const summary = this.getNoteSummary(pathKey);

    const blRows = db
      .prepare(
        `SELECT wl.source_path_key, wl.source_block_id, wl.context_snippet, wl.origin,
                n.rel_path, n.title, n.updated_at
         FROM wiki_links wl
         JOIN notes n ON n.path_key = wl.source_path_key
         WHERE wl.resolved_path_key = ? AND wl.source_path_key != ?
         ORDER BY n.updated_at DESC`,
      )
      .all(pathKey, pathKey) as Array<{
      source_path_key: string;
      source_block_id: string | null;
      context_snippet: string;
      origin: 'body' | 'frontmatter';
      rel_path: string;
      title: string;
      updated_at: string;
    }>;

    const backlinks: BacklinkItem[] = blRows.map((r) => ({
      sourcePathKey: r.source_path_key,
      sourceRelPath: r.rel_path,
      sourceTitle: r.title,
      sourceBlockId: r.source_block_id,
      contextSnippet: r.context_snippet,
      origin: r.origin,
      updatedAt: r.updated_at,
    }));

    const outRows = db
      .prepare(
        `SELECT DISTINCT wl.resolved_path_key
         FROM wiki_links wl
         WHERE wl.source_path_key = ? AND wl.resolved_path_key IS NOT NULL AND wl.resolved_path_key != ?`,
      )
      .all(pathKey, pathKey) as Array<{ resolved_path_key: string }>;
    const outKeys = outRows.map((r) => r.resolved_path_key);
    const outSummaryMap = this.getNoteSummaries(outKeys);
    const outbound = outKeys
      .map((k) => outSummaryMap.get(k))
      .filter((x): x is NoteSummary => x !== undefined);

    const unlinkedMentions: UnlinkedMention[] = [];
    if (summary && summary.title.length >= 4 && !summary.isDaily) {
      const linkedSet = new Set(backlinks.map((b) => b.sourcePathKey));
      linkedSet.add(pathKey);
      const candidates = db
        .prepare(
          `SELECT nb.note_path_key, nb.block_id, nb.plain_text, n.rel_path, n.title
           FROM note_blocks nb
           JOIN notes n ON n.path_key = nb.note_path_key
           WHERE nb.note_path_key != ? AND nb.node_type = 'paragraph' AND nb.plain_text LIKE ? ESCAPE '\\'
           LIMIT 20`,
        )
        .all(pathKey, `%${escapeSqlLike(summary.title)}%`) as Array<{
        note_path_key: string;
        block_id: string;
        plain_text: string;
        rel_path: string;
        title: string;
      }>;
      const tLower = summary.title.toLowerCase();
      for (const c of candidates) {
        if (linkedSet.has(c.note_path_key)) continue;
        const idx = c.plain_text.toLowerCase().indexOf(tLower);
        if (idx === -1) continue;
        unlinkedMentions.push({
          sourcePathKey: c.note_path_key,
          sourceRelPath: c.rel_path,
          sourceTitle: c.title,
          blockId: c.block_id,
          snippet: c.plain_text.slice(0, 180),
          matchFrom: idx,
          matchTo: idx + summary.title.length,
        });
      }
    }

    const headings = (
      db
        .prepare(
          'SELECT level, text, slug, block_id, line_start FROM note_headings WHERE note_path_key = ? ORDER BY ordinal',
        )
        .all(pathKey) as Array<{
        level: number;
        text: string;
        slug: string;
        block_id: string;
        line_start: number;
      }>
    ).map((h) => ({
      level: Math.min(6, Math.max(1, h.level)) as OutlineHeading['level'],
      text: h.text,
      slug: h.slug,
      blockId: h.block_id,
      lineStart: h.line_start,
    }));

    const localGraph = buildLocalGraph(db, pathKey, includeSemantic);
    return { summary, backlinks, outbound, unlinkedMentions, headings, localGraph };
  }

  resolveWikiLink(fromRelPath: string, rawTarget: string): {
    exists: boolean;
    resolvedRelPath: string | null;
    summary: NoteSummary | null;
    targetHeading?: string;
    targetBlockId?: string;
  } {
    const db = this.getReadDb();
    const cleaned = rawTarget.split('|')[0].trim();
    const [stemPart, subPart] = cleaned.split('#');
    const resolvedKey = resolveTargetPathKey(db, toPathKey(fromRelPath), stemPart);
    if (!resolvedKey) {
      return { exists: false, resolvedRelPath: null, summary: null };
    }
    const summary = this.getNoteSummary(resolvedKey);
    return {
      exists: summary !== null,
      resolvedRelPath: summary?.relPath ?? null,
      summary,
      targetHeading: subPart && !subPart.startsWith('^') ? subPart : undefined,
      targetBlockId: subPart && subPart.startsWith('^') ? subPart.slice(1) : undefined,
    };
  }

  suggestWikiTargets(
    query: string,
    fromRelPath = '',
    limit = 12,
  ): Array<{ relPath: string; title: string; folder: string; matchedAlias?: string }> {
    const db = this.getReadDb();
    const q = query.trim().toLowerCase();
    const qEsc = escapeSqlLike(q);
    const fromFolder = fromRelPath ? getFolder(fromRelPath) : '';

    const rows = q
      ? (db
          .prepare(
            `SELECT n.rel_path, n.title, n.folder,
                    (SELECT na.alias FROM note_aliases na WHERE na.note_path_key = n.path_key AND na.alias_lower LIKE ? ESCAPE '\\' LIMIT 1) AS matched_alias
             FROM notes n
             WHERE lower(n.title) LIKE ? ESCAPE '\\' OR n.stem_lower LIKE ? ESCAPE '\\' OR EXISTS (
               SELECT 1 FROM note_aliases na WHERE na.note_path_key = n.path_key AND na.alias_lower LIKE ? ESCAPE '\\'
             )
             ORDER BY
               CASE WHEN n.folder = ? THEN 0 ELSE 1 END,
               CASE WHEN lower(n.title) = ? OR n.stem_lower = ? THEN 0
                    WHEN lower(n.title) LIKE ? ESCAPE '\\' OR n.stem_lower LIKE ? ESCAPE '\\' THEN 1
                    ELSE 2 END,
               n.is_pinned DESC,
               n.updated_at DESC
             LIMIT ?`,
          )
          .all(`%${qEsc}%`, `%${qEsc}%`, `%${qEsc}%`, `%${qEsc}%`, fromFolder, q, q, `${qEsc}%`, `${qEsc}%`, limit) as Array<{
          rel_path: string;
          title: string;
          folder: string;
          matched_alias: string | null;
        }>)
      : (db
          .prepare(
            `SELECT rel_path, title, folder, NULL AS matched_alias
             FROM notes
             ORDER BY CASE WHEN folder = ? THEN 0 ELSE 1 END, is_pinned DESC, updated_at DESC
             LIMIT ?`,
          )
          .all(fromFolder, limit) as Array<{
          rel_path: string;
          title: string;
          folder: string;
          matched_alias: string | null;
        }>);

    return rows.map((r) => ({
      relPath: r.rel_path,
      title: r.title,
      folder: r.folder,
      matchedAlias: r.matched_alias ?? undefined,
    }));
  }

  search(query: string, scope: 'all' | 'notes' | 'databases' = 'all', tag?: string, limit = 40): SearchHit[] {
    return searchVault(this.getReadDb(), query, scope, tag, limit);
  }

  getGlobalGraph(opts: { query?: string; tags?: string[]; includeSemantic: boolean; includeOrphans: boolean }): GraphSnapshot {
    return buildGlobalGraph(this.getReadDb(), opts);
  }

  getEmbeddingStats(modelKey: string | null): { embeddedNotes: number; totalNotes: number } {
    if (!this.readDb) return { embeddedNotes: 0, totalNotes: 0 };
    const totalNotes = (this.readDb.prepare('SELECT count(*) AS c FROM notes').get() as { c: number }).c;
    if (!modelKey) return { embeddedNotes: 0, totalNotes };
    const embeddedNotes = (
      this.readDb
        .prepare('SELECT count(*) AS c FROM note_embeddings WHERE model_key = ?')
        .get(modelKey) as { c: number }
    ).c;
    return { embeddedNotes, totalNotes };
  }

  async saveChunkEmbeddings(modelKey: string, items: Array<{ textHash: string; vector: number[] }>): Promise<void> {
    if (!this.isOpen() || items.length === 0) return;
    await this.callRpc('saveChunkEmbeddings', { modelKey, items });
    if (this.readDb) {
      this.vectors.loadFromDb(this.readDb, modelKey);
    }
  }

  async recomputeNoteEmbeddings(modelKey: string): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('recomputeNoteEmbeddings', { modelKey });
  }

  getCachedBriefing(dateIso: string): { contentMd: string; citations: Citation[]; collapsed: boolean; sourceFingerprint: string } | null {
    if (!this.readDb) return null;
    const row = this.readDb
      .prepare('SELECT content_md, citations_json, collapsed, source_fingerprint FROM daily_briefings WHERE daily_date = ?')
      .get(dateIso) as
      | { content_md: string; citations_json: string; collapsed: number; source_fingerprint: string }
      | undefined;
    if (!row) return null;
    let citations: Citation[] = [];
    try {
      citations = JSON.parse(row.citations_json) as Citation[];
    } catch {
      citations = [];
    }
    return {
      contentMd: row.content_md,
      citations,
      collapsed: row.collapsed === 1,
      sourceFingerprint: row.source_fingerprint,
    };
  }

  async saveBriefing(
    dateIso: string,
    contentMd: string,
    citations: Citation[],
    fingerprint: string,
    modelKey: string,
  ): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('saveBriefing', {
      dateIso,
      contentMd,
      citationsJson: JSON.stringify(citations),
      fingerprint,
      modelKey,
      now: Date.now(),
    });
  }

  async setBriefingCollapsed(dateIso: string, collapsed: boolean): Promise<void> {
    if (!this.isOpen()) return;
    await this.callRpc('setBriefingCollapsed', { dateIso, collapsed });
  }

  getMissingChunkTexts(modelKey: string, limit = 64): Array<{ textHash: string; text: string }> {
    if (!this.readDb) return [];
    return this.readDb
      .prepare(
        `SELECT DISTINCT rc.text_hash AS textHash, (rc.heading_path || '\n' || rc.text) AS text
         FROM rag_chunks rc
         LEFT JOIN chunk_embeddings ce ON ce.text_hash = rc.text_hash AND ce.model_key = ?
         WHERE ce.text_hash IS NULL
         LIMIT ?`,
      )
      .all(modelKey, limit) as Array<{ textHash: string; text: string }>;
  }

  computeBriefingFingerprint(dateIso: string): string {
    if (!this.readDb) return sha256Hex(dateIso);
    const yesterdayIso = addDaysIso(dateIso, -1);
    const tasks = this.readDb
      .prepare(
        `SELECT t.task_id, t.checked, t.text, t.due_date FROM tasks t
         JOIN notes n ON n.path_key = t.note_path_key
         WHERE n.daily_date = ?
            OR (t.checked = 0 AND n.daily_date = ?)
            OR (t.checked = 0 AND t.due_date IS NOT NULL AND t.due_date <= ?)
            OR (t.checked = 0 AND n.is_daily = 1 AND n.daily_date < ? AND n.daily_date >= date(?, '-7 days'))
         ORDER BY t.task_id ASC`,
      )
      .all(dateIso, yesterdayIso, dateIso, dateIso, dateIso);

    const overdueRows = this.readDb
      .prepare(
        `SELECT path_key, body_hash, json_extract(frontmatter_json, '$.due') AS due_val,
                json_extract(frontmatter_json, '$.status') AS status_val
         FROM notes
         WHERE is_daily = 0
           AND json_extract(frontmatter_json, '$.due') IS NOT NULL
           AND json_extract(frontmatter_json, '$.due') <= ?
           AND lower(coalesce(json_extract(frontmatter_json, '$.status'), '')) NOT IN ('done', 'reviewed')
         ORDER BY path_key ASC`,
      )
      .all(dateIso);

    const mmdd = dateIso.slice(5);
    let onThisDayKeys = this.readDb
      .prepare(
        `SELECT path_key, mtime_ms FROM notes
         WHERE is_daily = 1 AND substr(daily_date, 6, 5) = ? AND daily_date < ?
         ORDER BY daily_date DESC LIMIT 3`,
      )
      .all(mmdd, dateIso) as Array<{ path_key: string; mtime_ms: number }>;

    if (onThisDayKeys.length === 0) {
      const approx = addDaysIso(dateIso, -365);
      onThisDayKeys = this.readDb
        .prepare('SELECT path_key, mtime_ms FROM notes WHERE is_daily = 1 AND daily_date = ?')
        .all(approx) as Array<{ path_key: string; mtime_ms: number }>;
    }

    return sha256Hex(JSON.stringify({ dateIso, tasks, overdueRows, onThisDayKeys }));
  }
}
