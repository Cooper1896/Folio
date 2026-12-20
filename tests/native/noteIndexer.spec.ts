import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import { searchVault } from '@main/index/search';
import { IndexClient } from '@main/index/IndexClient';
import { InMemoryVectorStore } from '@main/index/vectorStore';
import { assembleContext } from '@main/ai/context/assemble';
import { retrieveHybridChunks } from '@main/ai/context/retrieval';
import { verifyAndNormalizeCitations } from '@main/ai/context/citations';
import { SpotlightStreamParser } from '@main/ai/spotlightParser';
import { copySampleVault, schemaSql } from './helpers';

describe('Note indexer, worker RPC parity and AI context packing', () => {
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

  it('packs AI context for long notes and normalizes citations (A-06, A-07, A-09)', () => {
    const { db } = openWriteDatabase(':memory:', schemaSql);
    try {
      const sections: string[] = ['---\ntitle: Long Spec\naliases:\n  - LongAlias\n---\n\n# Long Spec\n'];
      for (let s = 1; s <= 40; s++) {
        sections.push(
          `## Section ${s}\n\n${`Detailed architecture paragraph ${s} discussing vector compaction and CRDT convergence. `.repeat(18)}\n`,
        );
      }
      const longMd = sections.join('\n');
      const longBuf = Buffer.from(longMd, 'utf8');
      indexNoteInDb(db, {
        relPath: 'g/LongSpec.md',
        buffer: longBuf,
        sizeBytes: longBuf.length,
        mtimeMs: Date.now(),
      });

      const anchorBlock = db
        .prepare(
          "SELECT block_id, plain_text FROM note_blocks WHERE note_path_key = 'g/longspec.md' AND plain_text LIKE '%paragraph 20%' LIMIT 1",
        )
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
