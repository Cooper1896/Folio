import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const mockedUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-native-userdata-'));

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'userData' ? mockedUserDataDir : os.tmpdir()),
  },
  shell: {
    showItemInFolder: vi.fn(),
  },
  net: {
    isOnline: () => false,
  },
}));

import { openWriteDatabase } from '@main/index/connection';
import { indexNoteInDb } from '@main/index/noteIndexer';
import { reResolveAllLinks } from '@main/index/linkResolver';
import { searchVault } from '@main/index/search';
import { buildGlobalGraph, buildLocalGraph } from '@main/index/graphQuery';
import { IndexClient } from '@main/index/IndexClient';
import { InMemoryVectorStore, normalizeL2 } from '@main/index/vectorStore';
import { DatabaseService } from '@main/db/DatabaseService';
import { SelfWriteRegistry } from '@main/vault/selfWriteRegistry';
import { atomicWriteFile } from '@main/vault/atomicWrite';
import { decodeTextBuffer, encodeTextBuffer } from '@main/vault/textCodec';
import { detectConflictCanonicalStem, isConflictSiblingPair } from '@main/vault/cloudDetect';
import { VaultWatcher, type WatchedChange } from '@main/vault/watcher';
import { VaultManager } from '@main/vault/VaultManager';
import { assembleContext } from '@main/ai/context/assemble';
import { retrieveHybridChunks } from '@main/ai/context/retrieval';
import { verifyAndNormalizeCitations } from '@main/ai/context/citations';
import { SpotlightStreamParser } from '@main/ai/spotlightParser';
import { materializeDateTemplates } from '@shared/dates';

const schemaSql = fs.readFileSync(path.resolve('electron/main/index/migrations/001_init.sql'), 'utf8');

function copySampleVault(target: string): void {
  const srcRoot = path.resolve('sample-vault');
  const walk = (src: string, dst: string) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const matName = materializeDateTemplates(e.name);
      const sFull = path.join(src, e.name);
      const dFull = path.join(dst, matName);
      if (e.isDirectory()) walk(sFull, dFull);
      else fs.writeFileSync(dFull, materializeDateTemplates(fs.readFileSync(sFull, 'utf8')), 'utf8');
    }
  };
  walk(srcRoot, target);
}

async function waitFor<T>(fn: () => T | undefined | null, timeoutMs = 4000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = fn();
    if (val !== undefined && val !== null) return val;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe('native SQLite index, dual FTS5, and atomic writes', () => {
  it('indexes sample-vault notes and executes Latin + CJK FTS5 queries', () => {
    const { db } = openWriteDatabase(':memory:', schemaSql);
    const sampleDir = path.resolve('sample-vault');

    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === '.folio') continue;
          walk(full);
        } else if (e.name.endsWith('.md')) {
          const rel = path.relative(sampleDir, full).replace(/\\/g, '/');
          const matRel = materializeDateTemplates(rel);
          const matText = materializeDateTemplates(fs.readFileSync(full, 'utf8'));
          const buf = Buffer.from(matText, 'utf8');
          indexNoteInDb(db, { relPath: matRel, buffer: buf, sizeBytes: buf.length, mtimeMs: Date.now() });
        }
      }
    };
    walk(sampleDir);

    const zhBuf = Buffer.from('# 知识图谱架构\n\n本地优先同步引擎支持毫秒级语义检索。\n', 'utf8');
    indexNoteInDb(db, { relPath: '01 Architecture/知识图谱架构.md', buffer: zhBuf, sizeBytes: zhBuf.length, mtimeMs: Date.now() });

    reResolveAllLinks(db);

    const latinHits = searchVault(db, 'tombstone', 'notes');
    expect(latinHits.length).toBeGreaterThanOrEqual(2);
    expect(latinHits[0].snippetHtml).toContain('<mark>');

    const cjkHits = searchVault(db, '本地优先同步', 'notes');
    expect(cjkHits.length).toBe(1);
    expect(cjkHits[0].title).toBe('知识图谱架构');

    const blCount = (db.prepare('SELECT count(*) AS c FROM wiki_links WHERE resolved_path_key IS NOT NULL').get() as { c: number }).c;
    expect(blCount).toBeGreaterThan(8);
    db.close();
  });

  it('prevents self-write echoes and preserves CRLF/BOM on atomic writes', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-atomic-'));
    try {
      const dest = path.join(tmpRoot, 'crlf.md');
      const buf = encodeTextBuffer('# Title\nLine two\n', { eol: 'CRLF', hasBom: true });
      await atomicWriteFile(tmpRoot, dest, buf, 'crlf.md');
      const readBack = fs.readFileSync(dest);
      const decoded = decodeTextBuffer(readBack);
      expect(decoded.eol).toBe('CRLF');
      expect(decoded.hasBom).toBe(true);

      const reg = new SelfWriteRegistry();
      reg.register('crlf.md', 'abc123', 1000);
      expect(reg.consumeIfSelfWrite('crlf.md', 'different')).toBe(false);
      expect(reg.consumeIfSelfWrite('crlf.md', 'abc123')).toBe(true);
      expect(reg.consumeIfSelfWrite('crlf.md', 'abc123')).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('runs compiled indexer.worker.js RPC round-trip with directInProcess parity (I-01)', async () => {
    const workerScript = path.resolve('out/main/indexer.worker.js');
    expect(fs.existsSync(workerScript)).toBe(true);

    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-worker-'));
    copySampleVault(tmpVault);
    const workerDbPath = path.join(tmpVault, '.folio', 'worker.db');
    const directDbPath = path.join(tmpVault, '.folio', 'direct.db');

    const workerClient = new IndexClient({ workerPath: workerScript });
    const directClient = new IndexClient({ directInProcess: true });

    try {
      await workerClient.open(tmpVault, workerDbPath, [], null);
      await directClient.open(tmpVault, directDbPath, [], null);

      const wIndexed = await workerClient.reconcileAll(true);
      const dIndexed = await directClient.reconcileAll(true);
      expect(wIndexed).toBeGreaterThan(5);
      expect(wIndexed).toBe(dIndexed);
      expect(workerClient.getCounts()).toEqual(directClient.getCounts());
      expect(() => workerClient.getWriteDb()).toThrow(/isolated in indexer\.worker/);

      const extraText = '# Worker RPC Note\n\n#worker-test\n\n分布式协同与 CRDT 验证。\n';
      const extraBuf = Buffer.from(extraText, 'utf8');
      fs.writeFileSync(path.join(tmpVault, 'WorkerRPC.md'), extraBuf);
      await workerClient.indexSingleFile('WorkerRPC.md', extraBuf, extraBuf.length, Date.now());
      await directClient.indexSingleFile('WorkerRPC.md', extraBuf, extraBuf.length, Date.now());

      const wHits = searchVault(workerClient.getReadDb(), 'CRDT', 'notes', 'worker-test');
      const dHits = searchVault(directClient.getReadDb(), 'CRDT', 'notes', 'worker-test');
      expect(wHits.map((h) => h.pathKey)).toEqual(['workerrpc.md']);
      expect(dHits.map((h) => h.pathKey)).toEqual(['workerrpc.md']);

      await workerClient.removeSingleFile('workerrpc.md');
      await directClient.removeSingleFile('workerrpc.md');
      expect(searchVault(workerClient.getReadDb(), 'Worker RPC Note', 'notes')).toEqual([]);
      expect(workerClient.getCounts()).toEqual(directClient.getCounts());
    } finally {
      await workerClient.close();
      await directClient.close();
      fs.rmSync(tmpVault, { recursive: true, force: true });
    }
  });

  it('recovers cleanly from corrupt SQLite file on Windows and applies full pragmas (I-09)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-corrupt-'));
    const dbPath = path.join(tmpDir, 'index.db');
    try {
      const initial = openWriteDatabase(dbPath, schemaSql);
      expect(initial.rebuilt).toBe(false);
      initial.db.close();

      fs.writeFileSync(dbPath, Buffer.from('corrupt sqlite header bytes!!', 'utf8'));
      const recovered = openWriteDatabase(dbPath, schemaSql);
      expect(recovered.rebuilt).toBe(true);

      const jm = (recovered.db.pragma('journal_mode', { simple: true }) as string).toLowerCase();
      const cacheSize = recovered.db.pragma('cache_size', { simple: true }) as number;
      const fk = recovered.db.pragma('foreign_keys', { simple: true }) as number;
      const mmapSize = recovered.db.pragma('mmap_size', { simple: true }) as number;

      expect(jm).toBe('wal');
      expect(cacheSize).toBe(-64000);
      expect(fk).toBe(1);
      expect(mmapSize).toBe(268435456);
      recovered.db.close();

      const backups = fs.readdirSync(tmpDir).filter((f) => f.startsWith('index.db.corrupt.'));
      expect(backups.length).toBe(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('performs VaultManager 3-way diff3Merge, conflict detection, and reloads vectors on reopen (M-02, I-02)', async () => {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-vm-'));
    copySampleVault(tmpVault);

    const index = new IndexClient({ directInProcess: true });
    const dbs = new DatabaseService(index);
    const vm = new VaultManager(index, dbs);

    try {
      await vm.openVault(tmpVault);
      const rel = '01 Architecture/CRDT Merge Notes.md';
      const note = await vm.readNote(rel);

      // 1. Disjoint external disk edit + editor edit -> clean 3-way merge
      const abs = path.join(tmpVault, rel);
      const origRaw = fs.readFileSync(abs, 'utf8');
      fs.writeFileSync(abs, origRaw.trimEnd() + '\n\nExternal disk footer line.\n', 'utf8');

      const lines = note.bodyMarkdown.split('\n');
      lines[0] = '# CRDT Merge Notes (Editor Title Line)';
      const editorBody = lines.join('\n');

      const mergeRes = await vm.writeNote(rel, editorBody, note.contentHash);
      expect(mergeRes.status).toBe('merged');
      if (mergeRes.status === 'merged') {
        expect(mergeRes.mergedBodyMarkdown).toContain('Editor Title Line');
        expect(mergeRes.mergedBodyMarkdown).toContain('External disk footer line.');
      }

      // 2. Overlapping edit on same line -> conflict detection
      const postMerge = await vm.readNote(rel);
      const postDiskRaw = fs.readFileSync(abs, 'utf8');
      fs.writeFileSync(abs, postDiskRaw.replace('Editor Title Line', 'Disk Overlapping Line'), 'utf8');

      const conflictBody = postMerge.bodyMarkdown.replace('Editor Title Line', 'Editor Overlapping Line');
      const conflictRes = await vm.writeNote(rel, conflictBody, postMerge.contentHash);
      expect(conflictRes.status).toBe('conflict');
      if (conflictRes.status === 'conflict') {
        expect(conflictRes.diskBodyMarkdown).toContain('Disk Overlapping Line');
      }

      // 3. Persist chunk embedding & verify loadVectors restores it after vault reopen
      const wDb = index.getWriteDb();
      const firstChunk = wDb.prepare('SELECT text_hash FROM rag_chunks LIMIT 1').get() as { text_hash: string };
      expect(firstChunk).toBeTruthy();
      const modelKey = 'openai-compatible:text-embedding-3-small';
      const vec = normalizeL2([1, 0, 0, 0]);
      wDb
        .prepare(
          'INSERT OR REPLACE INTO chunk_embeddings (text_hash, model_key, dims, vector_f32, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(firstChunk.text_hash, modelKey, 4, Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength), Date.now());

      await vm.close();
      expect(index.vectors.size()).toBe(0);

      await vm.openVault(tmpVault);
      const loaded = index.loadVectors(modelKey);
      expect(loaded).toBeGreaterThanOrEqual(1);
      expect(index.vectors.size()).toBe(loaded);
    } finally {
      await vm.close();
      fs.rmSync(tmpVault, { recursive: true, force: true });
    }
  });

  it('gates iCloud * 2.md conflicts, suppresses self-writes, and pairs chokidar renames even with add->change (M-09)', async () => {
    expect(detectConflictCanonicalStem('Note 2.md', null)).toBeNull();
    expect(detectConflictCanonicalStem('Note 2.md', 'onedrive')).toBeNull();
    expect(detectConflictCanonicalStem('Note 2.md', 'icloud')).toEqual({
      canonical: 'Note.md',
      kind: 'icloud',
    });
    expect(isConflictSiblingPair('Note 2.md', 100_000, 'Note.md', 110_000, 'icloud')).toBe(true);
    expect(isConflictSiblingPair('Note 2.md', 100_000, 'Note.md', 500_000, 'icloud')).toBe(false);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-watch-'));
    const selfWrites = new SelfWriteRegistry();
    const received: WatchedChange[] = [];
    const hashes = new Map<string, string>();
    const watcher = new VaultWatcher(tmpRoot, selfWrites, {
      getKnownHash: (pk) => hashes.get(pk) ?? null,
      onChanges: (batch) => received.push(...batch),
    });

    try {
      const aPath = path.join(tmpRoot, 'Alpha.md');
      const aBuf = Buffer.from('# Alpha\n\nStable content for rename test.\n', 'utf8');
      const aHash = createHash('sha256').update(aBuf).digest('hex');
      fs.writeFileSync(aPath, aBuf);
      hashes.set('alpha.md', aHash);

      watcher.start();
      // Wait for chokidar async initial scan to settle, then verify live watching with a warmup file
      await new Promise((r) => setTimeout(r, 350));
      fs.writeFileSync(path.join(tmpRoot, 'Warmup.md'), '# Warmup\n', 'utf8');
      await waitFor(() => received.find((c) => c.kind === 'add' && c.relPath === 'Warmup.md'), 5000);
      received.length = 0;

      // Self-write suppression
      const selfBuf = Buffer.from('# Alpha\n\nSelf written update.\n', 'utf8');
      const selfHash = createHash('sha256').update(selfBuf).digest('hex');
      selfWrites.register('alpha.md', selfHash);
      await atomicWriteFile(tmpRoot, aPath, selfBuf, 'alpha.md');
      hashes.set('alpha.md', selfHash);
      await new Promise((r) => setTimeout(r, 350));
      expect(received.filter((c) => c.kind === 'change')).toEqual([]);

      // External rename: unlink + add + immediate change within debounce window
      const bPath = path.join(tmpRoot, 'Beta.md');
      fs.unlinkSync(aPath);
      fs.writeFileSync(bPath, selfBuf);
      setTimeout(() => {
        if (fs.existsSync(bPath)) fs.writeFileSync(bPath, selfBuf);
      }, 20);

      const renameEvt = await waitFor(
        () => received.find((c): c is Extract<WatchedChange, { kind: 'rename' }> => c.kind === 'rename'),
        5000,
      ).catch((err) => {
        throw new Error(`${(err as Error).message}; received=${JSON.stringify(received)}`);
      });
      expect(renameEvt.oldRelPath).toBe('Alpha.md');
      expect(renameEvt.newRelPath).toBe('Beta.md');
    } finally {
      await watcher.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('verifies SQL tag filtering, mixed CJK+Latin search, graph orphan/1-hop rules, and AI context packing/citations (I-05, I-06, I-08, A-06, A-07, A-09)', () => {
    const { db } = openWriteDatabase(':memory:', schemaSql);
    try {
      // >45 untagged notes containing "sharedterm" so JS post-filtering after LIMIT 40 would have dropped the tagged note
      for (let i = 0; i < 45; i++) {
        const buf = Buffer.from(`# Untagged ${i}\n\nsharedterm sharedterm sharedterm ${i}\n`, 'utf8');
        indexNoteInDb(db, { relPath: `bulk/u-${i}.md`, buffer: buf, sizeBytes: buf.length, mtimeMs: Date.now() });
      }
      const taggedBuf = Buffer.from('# Tagged Target\n\n#specialtag\n\nOne mention of sharedterm and CRDT 知识图谱.\n', 'utf8');
      indexNoteInDb(db, { relPath: 'bulk/tagged.md', buffer: taggedBuf, sizeBytes: taggedBuf.length, mtimeMs: Date.now() });
      reResolveAllLinks(db);

      const taggedHits = searchVault(db, 'sharedterm', 'notes', 'specialtag', 10);
      expect(taggedHits.map((h) => h.relPath)).toEqual(['bulk/tagged.md']);

      const mixedHits = searchVault(db, 'CRDT 知识图谱', 'notes');
      expect(mixedHits.map((h) => h.relPath)).toContain('bulk/tagged.md');

      // I-06: When ALL nodes are orphans and includeOrphans is false, result must be empty
      const noOrphans = buildGlobalGraph(db, { includeSemantic: false, includeOrphans: false });
      expect(noOrphans.nodes).toEqual([]);

      // I-08: 1-hop local graph excludes 2-hop neighbors
      const hubBuf = Buffer.from('# Hub\n\nLinks to [[Hop1]].\n', 'utf8');
      const hop1Buf = Buffer.from('# Hop1\n\nLinks to [[Hop2]].\n', 'utf8');
      const hop2Buf = Buffer.from('# Hop2\n\nFar away leaf.\n', 'utf8');
      indexNoteInDb(db, { relPath: 'g/Hub.md', buffer: hubBuf, sizeBytes: hubBuf.length, mtimeMs: Date.now() });
      indexNoteInDb(db, { relPath: 'g/Hop1.md', buffer: hop1Buf, sizeBytes: hop1Buf.length, mtimeMs: Date.now() });
      indexNoteInDb(db, { relPath: 'g/Hop2.md', buffer: hop2Buf, sizeBytes: hop2Buf.length, mtimeMs: Date.now() });
      reResolveAllLinks(db);

      const local = buildLocalGraph(db, 'g/hub.md', false);
      expect(local.nodes.map((n) => n.title).sort()).toEqual(['Hop1', 'Hub']);

      // A-06: Long note > 8,500 tokens uses outline + active anchor window packing
      const sections: string[] = ['---\ntitle: Long Spec\naliases:\n  - LongAlias\n---\n\n# Long Spec\n'];
      for (let s = 1; s <= 40; s++) {
        sections.push(`## Section ${s}\n\n${`Detailed architecture paragraph ${s} discussing vector compaction and CRDT convergence. `.repeat(18)}\n`);
      }
      const longMd = sections.join('\n');
      const longBuf = Buffer.from(longMd, 'utf8');
      indexNoteInDb(db, { relPath: 'g/LongSpec.md', buffer: longBuf, sizeBytes: longBuf.length, mtimeMs: Date.now() });

      const anchorBlock = db
        .prepare("SELECT block_id, plain_text FROM note_blocks WHERE note_path_key = 'g/longspec.md' AND plain_text LIKE '%paragraph 20%' LIMIT 1")
        .get() as { block_id: string; plain_text: string };
      expect(anchorBlock).toBeTruthy();

      const vectors = new InMemoryVectorStore();
      const assembled = assembleContext(db, vectors, {
        scope: { scopes: ['current'], currentNotePath: 'g/LongSpec.md' },
        prompt: 'Explain paragraph 20 convergence',
        activeAnchor: {
          blockId: anchorBlock.block_id,
          quoteText: anchorBlock.plain_text.slice(0, 60),
          prefix: '',
          suffix: '',
        },
        excludePrivate: false,
      });
      expect(assembled.contextXml).toContain('Document Outline:');
      expect(assembled.contextXml).toContain('Active Context Window:');
      expect(assembled.contextXml).toContain(anchorBlock.block_id);
      expect(assembled.contextXml.length).toBeLessThan(longMd.length);

      // A-07 & MMR per-note cap in retrieveHybridChunks
      const chunks = retrieveHybridChunks(db, vectors, {
        query: 'CRDT convergence',
        allowedNotes: new Set(['g/longspec.md']),
        limit: 10,
        maxPerNote: 2,
      });
      expect(chunks.length).toBeLessThanOrEqual(2);

      // A-09: real SQLite citation normalization + SpotlightStreamParser EOF flush
      const citRes = verifyAndNormalizeCitations(
        db,
        'Check [S1] and [[LongAlias]] and `[S1]`.',
        assembled.sources,
      );
      expect(citRes.markdown).toContain('[[Long Spec]]');
      expect(citRes.markdown).toContain('[[LongAlias]]');
      expect(citRes.markdown).toContain('`[S1]`');

      const parser = new SpotlightStreamParser();
      expect(parser.push('<folio-spotlight>{"anchorId":"a1"').visibleDelta).toBe('');
      expect(parser.flush()).toEqual({ visibleDelta: '', spotlight: null });
    } finally {
      db.close();
    }
  });
});
