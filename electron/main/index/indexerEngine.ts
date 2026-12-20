import type Database from 'better-sqlite3';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CloudProvider } from '@shared/types/vault';
import { openWriteDatabase } from './connection';
import { indexNoteInDb, removeNoteFromDb } from './noteIndexer';
import { reResolveAllLinks } from './linkResolver';
import { recomputeSemanticEdges } from './suggestedLinks';
import { normalizeL2 } from './vectorStore';
import { indexDatabaseFileInDb, removeDatabaseByPathInDb } from '../db/dbIndexer';
import { walkVaultFiles } from '../vault/reconcile';
import { detectConflictCanonicalStem, isConflictSiblingPair } from '../vault/cloudDetect';
import { toAbsInVault, toPathKey } from '../vault/paths';
import { createLogger } from '../util/logger';
import type { IndexProgressInfo, WorkerRpcMap, WorkerRpcMethod } from './rpc';

const log = createLogger('IndexerEngine');

export class IndexerEngine {
  private writeDb: Database.Database | null = null;
  private vaultRoot: string | null = null;
  private privateFolders: string[] = [];
  private cloudProvider: CloudProvider | null = null;
  private onProgress?: (info: IndexProgressInfo) => void;

  setProgressListener(fn: (info: IndexProgressInfo) => void): void {
    this.onProgress = fn;
  }

  getWriteDb(): Database.Database {
    if (!this.writeDb) throw new Error('Index database not open');
    return this.writeDb;
  }

  async dispatch<M extends WorkerRpcMethod>(
    method: M,
    params: WorkerRpcMap[M]['req'],
  ): Promise<WorkerRpcMap[M]['res']> {
    switch (method) {
      case 'open': {
        const p = params as WorkerRpcMap['open']['req'];
        return this.open(p.vaultRoot, p.dbPath, p.privateFolders, p.cloudProvider) as WorkerRpcMap[M]['res'];
      }
      case 'close':
        this.close();
        return undefined as WorkerRpcMap[M]['res'];
      case 'setPrivateFolders': {
        const p = params as WorkerRpcMap['setPrivateFolders']['req'];
        this.setPrivateFolders(p.folders);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'reconcileAll': {
        const p = params as WorkerRpcMap['reconcileAll']['req'];
        const indexedCount = await this.reconcileAll(p.force, p.modelKey);
        return { indexedCount } as WorkerRpcMap[M]['res'];
      }
      case 'indexSingleFile': {
        const p = params as WorkerRpcMap['indexSingleFile']['req'];
        await this.indexSingleFile(p.relPath, Buffer.from(p.buffer), p.sizeBytes, p.mtimeMs, p.modelKey, p.hasConflictSibling);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'removeSingleFile': {
        const p = params as WorkerRpcMap['removeSingleFile']['req'];
        this.removeSingleFile(p.pathKey, p.modelKey);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'indexDatabaseFile': {
        const p = params as WorkerRpcMap['indexDatabaseFile']['req'];
        return this.indexDatabaseFile(p.relPath, p.buffer, p.mtimeMs) as WorkerRpcMap[M]['res'];
      }
      case 'removeDatabaseByPath': {
        const p = params as WorkerRpcMap['removeDatabaseByPath']['req'];
        this.removeDatabaseByPath(p.pathKey);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'saveAiCache': {
        const p = params as WorkerRpcMap['saveAiCache']['req'];
        this.saveAiCache(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'clearEmbeddings': {
        const p = params as WorkerRpcMap['clearEmbeddings']['req'];
        this.clearEmbeddings(p.modelKey);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'saveChunkEmbeddings': {
        const p = params as WorkerRpcMap['saveChunkEmbeddings']['req'];
        this.saveChunkEmbeddings(p.modelKey, p.items);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'recomputeNoteEmbeddings': {
        const p = params as WorkerRpcMap['recomputeNoteEmbeddings']['req'];
        this.recomputeNoteEmbeddings(p.modelKey);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'createThread': {
        const p = params as WorkerRpcMap['createThread']['req'];
        this.createThread(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'updateAnchorState': {
        const p = params as WorkerRpcMap['updateAnchorState']['req'];
        this.updateAnchorState(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'insertUserAndAssistantMessages': {
        const p = params as WorkerRpcMap['insertUserAndAssistantMessages']['req'];
        this.insertUserAndAssistantMessages(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'insertSpotlightAnchor': {
        const p = params as WorkerRpcMap['insertSpotlightAnchor']['req'];
        this.insertSpotlightAnchor(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'finalizeAssistantMessage': {
        const p = params as WorkerRpcMap['finalizeAssistantMessage']['req'];
        this.finalizeAssistantMessage(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'saveBriefing': {
        const p = params as WorkerRpcMap['saveBriefing']['req'];
        this.saveBriefing(p);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'setBriefingCollapsed': {
        const p = params as WorkerRpcMap['setBriefingCollapsed']['req'];
        this.setBriefingCollapsed(p.dateIso, p.collapsed);
        return undefined as WorkerRpcMap[M]['res'];
      }
      case 'importAiThreadsBackup': {
        const p = params as WorkerRpcMap['importAiThreadsBackup']['req'];
        this.importAiThreadsBackup(p.entries);
        return undefined as WorkerRpcMap[M]['res'];
      }
      default:
        throw new Error(`Unknown RPC method: ${String(method)}`);
    }
  }

  open(
    vaultRoot: string,
    dbPath: string,
    privateFolders: string[],
    cloudProvider: CloudProvider | null,
  ): { rebuilt: boolean } {
    this.close();
    this.vaultRoot = vaultRoot;
    this.privateFolders = privateFolders;
    this.cloudProvider = cloudProvider;
    const { db, rebuilt } = openWriteDatabase(dbPath);
    this.writeDb = db;
    return { rebuilt };
  }

  close(): void {
    if (this.writeDb) {
      try {
        this.writeDb.close();
      } catch {
        // ignore
      }
      this.writeDb = null;
    }
    this.vaultRoot = null;
    this.privateFolders = [];
    this.cloudProvider = null;
  }

  setPrivateFolders(folders: string[]): void {
    this.privateFolders = folders;
    if (!this.writeDb) return;
    const norm = folders
      .map((f) => f.replace(/\\/g, '/').toLowerCase().replace(/^\/+|\/+$/g, ''))
      .filter(Boolean);
    const notes = this.writeDb.prepare('SELECT path_key FROM notes').all() as Array<{ path_key: string }>;
    const upd = this.writeDb.prepare('UPDATE notes SET is_private = ? WHERE path_key = ?');
    const tx = this.writeDb.transaction(() => {
      for (const n of notes) {
        const isPriv = norm.some((pf) => n.path_key === pf || n.path_key.startsWith(`${pf}/`)) ? 1 : 0;
        upd.run(isPriv, n.path_key);
      }
    });
    tx();
  }

  async reconcileAll(force = false, modelKey: string | null = null): Promise<number> {
    if (!this.vaultRoot || !this.writeDb) return 0;
    this.onProgress?.({ phase: 'scanning', completed: 0, total: 0 });
    const discovered = await walkVaultFiles(this.vaultRoot);
    const noteFiles = discovered.filter((d) => d.entryKind === 'note');
    const dbFiles = discovered.filter((d) => d.entryKind === 'database');

    const existingRows = this.writeDb
      .prepare('SELECT path_key, size_bytes, mtime_ms, has_conflict_sibling FROM notes')
      .all() as Array<{ path_key: string; size_bytes: number; mtime_ms: number; has_conflict_sibling: number }>;
    const existingMap = new Map(existingRows.map((r) => [r.path_key, r]));
    const liveNoteKeys = new Set(noteFiles.map((f) => f.pathKey));

    // Track cloud conflict siblings (gating iCloud * 2.md by cloudProvider + mtime proximity)
    const noteFileByKey = new Map(noteFiles.map((f) => [f.pathKey, f]));
    const conflictParents = new Set<string>();
    for (const f of noteFiles) {
      const base = path.posix.basename(f.relPath);
      const detected = detectConflictCanonicalStem(base, this.cloudProvider);
      if (detected) {
        const dir = f.relPath.includes('/') ? f.relPath.slice(0, f.relPath.lastIndexOf('/')) : '';
        const parentKey = toPathKey(dir ? `${dir}/${detected.canonical}` : detected.canonical);
        const parentFile = noteFileByKey.get(parentKey);
        if (
          parentFile &&
          isConflictSiblingPair(
            base,
            f.mtimeMs,
            path.posix.basename(parentFile.relPath),
            parentFile.mtimeMs,
            this.cloudProvider,
          )
        ) {
          conflictParents.add(parentKey);
        }
      }
    }

    // Remove deleted notes
    for (const existingKey of existingMap.keys()) {
      if (!liveNoteKeys.has(existingKey)) {
        removeNoteFromDb(this.writeDb, existingKey);
      }
    }

    let indexedCount = 0;
    const total = noteFiles.length;
    this.onProgress?.({ phase: 'indexing', completed: 0, total });

    const updateConflictStmt = this.writeDb.prepare('UPDATE notes SET has_conflict_sibling = ? WHERE path_key = ?');

    for (let i = 0; i < noteFiles.length; i++) {
      const f = noteFiles[i];
      const prev = existingMap.get(f.pathKey);
      const hasConflict = conflictParents.has(f.pathKey);
      if (!force && prev && prev.size_bytes === f.sizeBytes && prev.mtime_ms === f.mtimeMs) {
        if ((prev.has_conflict_sibling === 1) !== hasConflict) {
          updateConflictStmt.run(hasConflict ? 1 : 0, f.pathKey);
        }
        this.onProgress?.({ phase: 'indexing', completed: i + 1, total });
        continue;
      }
      try {
        const buf = await fs.readFile(f.absPath);
        const st = await fs.stat(f.absPath);
        indexNoteInDb(this.writeDb, {
          relPath: f.relPath,
          buffer: buf,
          sizeBytes: st.size,
          mtimeMs: Math.floor(st.mtimeMs),
          birthtimeMs: st.birthtimeMs,
          privateFolders: this.privateFolders,
          hasConflictSibling: hasConflict,
        });
        indexedCount++;
      } catch (e) {
        log.warn(`Failed indexing ${f.relPath}:`, e);
      }
      if ((i + 1) % 8 === 0 || i + 1 === total) {
        this.onProgress?.({ phase: 'indexing', completed: i + 1, total });
      }
    }

    // Index database YAML files
    const liveDbKeys = new Set(dbFiles.map((d) => d.pathKey));
    const existingDbs = this.writeDb.prepare('SELECT path_key FROM databases').all() as Array<{ path_key: string }>;
    for (const d of existingDbs) {
      if (!liveDbKeys.has(d.path_key)) {
        this.writeDb.prepare('DELETE FROM databases WHERE path_key = ?').run(d.path_key);
      }
    }
    for (const df of dbFiles) {
      try {
        const buf = await fs.readFile(df.absPath);
        indexDatabaseFileInDb(this.writeDb, df.relPath, buf, df.mtimeMs);
      } catch (e) {
        log.warn(`Failed indexing database ${df.relPath}:`, e);
      }
    }

    reResolveAllLinks(this.writeDb);
    recomputeSemanticEdges(this.writeDb, modelKey);
    this.onProgress?.({ phase: 'idle', completed: total, total });
    return indexedCount;
  }

  private async detectConflictForSingleFile(relPath: string, mtimeMs: number): Promise<{ hasConflict: boolean; parentKeyToMark: string | null }> {
    if (!this.vaultRoot) return { hasConflict: false, parentKeyToMark: null };
    try {
      const abs = toAbsInVault(this.vaultRoot, relPath);
      const dir = path.dirname(abs);
      const myBase = path.basename(abs);
      const entries = await fs.readdir(dir);
      let hasConflict = false;
      for (const name of entries) {
        if (name === myBase) continue;
        const detected = detectConflictCanonicalStem(name, this.cloudProvider);
        if (detected && detected.canonical.toLowerCase() === myBase.toLowerCase()) {
          const sibSt = await fs.stat(path.join(dir, name)).catch(() => null);
          if (sibSt && isConflictSiblingPair(name, Math.floor(sibSt.mtimeMs), myBase, mtimeMs, this.cloudProvider)) {
            hasConflict = true;
            break;
          }
        }
      }

      let parentKeyToMark: string | null = null;
      const selfDetected = detectConflictCanonicalStem(myBase, this.cloudProvider);
      if (selfDetected) {
        const dirRel = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
        const parentRel = dirRel ? `${dirRel}/${selfDetected.canonical}` : selfDetected.canonical;
        const parentAbs = toAbsInVault(this.vaultRoot, parentRel);
        const parentSt = await fs.stat(parentAbs).catch(() => null);
        if (
          parentSt &&
          isConflictSiblingPair(myBase, mtimeMs, path.basename(parentAbs), Math.floor(parentSt.mtimeMs), this.cloudProvider)
        ) {
          parentKeyToMark = toPathKey(parentRel);
        }
      }

      return { hasConflict, parentKeyToMark };
    } catch {
      return { hasConflict: false, parentKeyToMark: null };
    }
  }

  async indexSingleFile(
    relPath: string,
    buffer: Buffer,
    sizeBytes: number,
    mtimeMs: number,
    modelKey: string | null,
    explicitHasConflict?: boolean,
  ): Promise<void> {
    if (!this.writeDb) return;
    let hasConflictSibling = explicitHasConflict;
    let parentKeyToMark: string | null = null;
    if (hasConflictSibling === undefined) {
      const detected = await this.detectConflictForSingleFile(relPath, mtimeMs);
      hasConflictSibling = detected.hasConflict;
      parentKeyToMark = detected.parentKeyToMark;
    }

    indexNoteInDb(this.writeDb, {
      relPath,
      buffer,
      sizeBytes,
      mtimeMs,
      privateFolders: this.privateFolders,
      hasConflictSibling,
    });
    if (parentKeyToMark) {
      this.writeDb.prepare('UPDATE notes SET has_conflict_sibling = 1 WHERE path_key = ?').run(parentKeyToMark);
    }
    reResolveAllLinks(this.writeDb);
    recomputeSemanticEdges(this.writeDb, modelKey);
  }

  removeSingleFile(pathKey: string, modelKey: string | null): void {
    if (!this.writeDb) return;
    removeNoteFromDb(this.writeDb, pathKey);
    reResolveAllLinks(this.writeDb);
    recomputeSemanticEdges(this.writeDb, modelKey);
  }

  indexDatabaseFile(relPath: string, buffer: Uint8Array, mtimeMs: number): boolean {
    if (!this.writeDb) return false;
    return indexDatabaseFileInDb(this.writeDb, relPath, buffer, mtimeMs);
  }

  removeDatabaseByPath(pathKey: string): void {
    if (!this.writeDb) return;
    removeDatabaseByPathInDb(this.writeDb, pathKey);
  }

  saveAiCache(p: WorkerRpcMap['saveAiCache']['req']): void {
    this.getWriteDb()
      .prepare(
        `INSERT OR REPLACE INTO db_ai_cache (db_id, note_path_key, column_id, source_hash, value_text, model_key, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(p.dbId, p.notePathKey, p.columnId, p.sourceHash, p.valueText, p.modelKey, Date.now());
  }

  clearEmbeddings(modelKey: string): void {
    if (!this.writeDb) return;
    this.writeDb.prepare('DELETE FROM chunk_embeddings WHERE model_key = ?').run(modelKey);
    this.writeDb.prepare('DELETE FROM note_embeddings WHERE model_key = ?').run(modelKey);
  }

  saveChunkEmbeddings(modelKey: string, items: Array<{ textHash: string; vector: number[] }>): void {
    if (!this.writeDb || items.length === 0) return;
    const now = Date.now();
    const ins = this.writeDb.prepare(
      `INSERT OR REPLACE INTO chunk_embeddings (text_hash, model_key, dims, vector_f32, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const tx = this.writeDb.transaction(() => {
      for (const item of items) {
        const norm = normalizeL2(item.vector);
        const buf = Buffer.from(norm.buffer, norm.byteOffset, norm.byteLength);
        ins.run(item.textHash, modelKey, norm.length, buf, now);
      }
    });
    tx();
  }

  recomputeNoteEmbeddings(modelKey: string): void {
    if (!this.writeDb) return;
    const rows = this.writeDb
      .prepare(
        `SELECT rc.note_path_key, ce.dims, ce.vector_f32
         FROM rag_chunks rc
         JOIN chunk_embeddings ce ON ce.text_hash = rc.text_hash AND ce.model_key = ?`,
      )
      .all(modelKey) as Array<{ note_path_key: string; dims: number; vector_f32: Buffer }>;

    const grouped = new Map<string, { dims: number; sum: Float32Array; count: number }>();
    for (const r of rows) {
      if (r.vector_f32.byteLength !== r.dims * 4) continue;
      const vec = new Float32Array(r.vector_f32.buffer, r.vector_f32.byteOffset, r.dims);
      let g = grouped.get(r.note_path_key);
      if (!g) {
        g = { dims: r.dims, sum: new Float32Array(r.dims), count: 0 };
        grouped.set(r.note_path_key, g);
      }
      if (g.dims !== r.dims) continue;
      for (let i = 0; i < r.dims; i++) g.sum[i] += vec[i];
      g.count++;
    }

    const now = Date.now();
    const ins = this.writeDb.prepare(
      `INSERT OR REPLACE INTO note_embeddings (note_path_key, model_key, dims, vector_f32, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const tx = this.writeDb.transaction(() => {
      for (const [noteKey, g] of grouped.entries()) {
        const avg = Array.from(g.sum, (v) => v / g.count);
        const norm = normalizeL2(avg);
        ins.run(noteKey, modelKey, norm.length, Buffer.from(norm.buffer, norm.byteOffset, norm.byteLength), now);
      }
    });
    tx();
    recomputeSemanticEdges(this.writeDb, modelKey);
  }

  createThread(p: WorkerRpcMap['createThread']['req']): void {
    const db = this.getWriteDb();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT OR IGNORE INTO ai_threads (thread_id, kind, note_path_key, secondary_path_key, title, scope_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(p.threadId, p.kind, p.noteKey, p.secKey, p.title, p.scopeJson, p.now, p.now);

      if (p.initialAnchor) {
        db.prepare(
          "UPDATE spotlight_anchors SET state = 'dismissed', updated_at = ? WHERE thread_id = ? AND state = 'active'",
        ).run(p.now, p.threadId);
        db.prepare(
          `INSERT INTO spotlight_anchors (
            anchor_id, thread_id, message_id, note_path_key, block_id, quote_text, prefix, suffix,
            rationale, suggested_replacement, state, created_at, updated_at
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, 'active', ?, ?)`,
        ).run(
          p.initialAnchor.anchorId,
          p.threadId,
          p.initialAnchor.noteKey,
          p.initialAnchor.blockId,
          p.initialAnchor.quoteText,
          p.initialAnchor.prefix,
          p.initialAnchor.suffix,
          p.now,
          p.now,
        );
      }
    });
    tx();
  }

  updateAnchorState(p: WorkerRpcMap['updateAnchorState']['req']): void {
    this.getWriteDb()
      .prepare('UPDATE spotlight_anchors SET state = ?, updated_at = ? WHERE anchor_id = ?')
      .run(p.state, p.now, p.anchorId);
  }

  insertUserAndAssistantMessages(p: WorkerRpcMap['insertUserAndAssistantMessages']['req']): void {
    const db = this.getWriteDb();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO ai_messages (message_id, thread_id, role, content, citations_json, status, created_at)
         VALUES (?, ?, 'user', ?, '[]', 'done', ?)`,
      ).run(p.userMsgId, p.threadId, p.prompt, p.now);

      db.prepare(
        `INSERT INTO ai_messages (message_id, thread_id, role, content, citations_json, status, model_key, created_at)
         VALUES (?, ?, 'assistant', '', '[]', 'streaming', ?, ?)`,
      ).run(p.assistantMsgId, p.threadId, p.modelKey, p.now + 1);

      db.prepare('UPDATE ai_threads SET scope_json = ?, updated_at = ? WHERE thread_id = ?').run(
        p.scopeJson,
        p.now,
        p.threadId,
      );
    });
    tx();
  }

  insertSpotlightAnchor(p: WorkerRpcMap['insertSpotlightAnchor']['req']): void {
    this.getWriteDb()
      .prepare(
        `INSERT INTO spotlight_anchors (
          anchor_id, thread_id, message_id, note_path_key, block_id, quote_text, prefix, suffix,
          rationale, suggested_replacement, state, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(
        p.anchorId,
        p.threadId,
        p.messageId,
        p.noteKey,
        p.blockId,
        p.quoteText,
        p.prefix,
        p.suffix,
        p.rationale,
        p.suggestedReplacement,
        p.now,
        p.now,
      );
  }

  finalizeAssistantMessage(p: WorkerRpcMap['finalizeAssistantMessage']['req']): void {
    this.getWriteDb()
      .prepare(
        `UPDATE ai_messages
         SET content = ?, citations_json = ?, spotlight_json = ?, status = ?, error_code = ?
         WHERE message_id = ?`,
      )
      .run(p.content, p.citationsJson, p.spotlightJson, p.status, p.errorCode, p.messageId);
  }

  saveBriefing(p: WorkerRpcMap['saveBriefing']['req']): void {
    this.getWriteDb()
      .prepare(
        `INSERT INTO daily_briefings (daily_date, content_md, citations_json, source_fingerprint, model_key, collapsed, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(daily_date) DO UPDATE SET
           content_md=excluded.content_md,
           citations_json=excluded.citations_json,
           source_fingerprint=excluded.source_fingerprint,
           model_key=excluded.model_key,
           updated_at=excluded.updated_at`,
      )
      .run(p.dateIso, p.contentMd, p.citationsJson, p.fingerprint, p.modelKey, p.now);
  }

  setBriefingCollapsed(dateIso: string, collapsed: boolean): void {
    this.getWriteDb()
      .prepare('UPDATE daily_briefings SET collapsed = ? WHERE daily_date = ?')
      .run(collapsed ? 1 : 0, dateIso);
  }

  importAiThreadsBackup(
    entries: Array<{ table: 'ai_threads' | 'ai_messages' | 'spotlight_anchors'; row: Record<string, unknown> }>,
  ): void {
    const db = this.getWriteDb();
    const ALLOWED_TABLES = new Set(['ai_threads', 'ai_messages', 'spotlight_anchors']);
    const tx = db.transaction(() => {
      for (const entry of entries) {
        if (!ALLOWED_TABLES.has(entry.table)) continue;
        const cols = Object.keys(entry.row).filter((c) => /^[a-zA-Z0-9_]+$/.test(c));
        if (cols.length === 0) continue;
        db.prepare(
          `INSERT OR IGNORE INTO ${entry.table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
        ).run(...cols.map((c) => entry.row[c]));
      }
    });
    tx();
  }
}
