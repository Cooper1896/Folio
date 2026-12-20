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

import { IndexClient } from '@main/index/IndexClient';
import { normalizeL2 } from '@main/index/vectorStore';
import { DatabaseService } from '@main/db/DatabaseService';
import { SelfWriteRegistry } from '@main/vault/selfWriteRegistry';
import { atomicWriteFile } from '@main/vault/atomicWrite';
import { decodeTextBuffer, encodeTextBuffer } from '@main/vault/textCodec';
import { VaultManager } from '@main/vault/VaultManager';
import { copySampleVault } from './helpers';

describe('Atomic writes, self-write suppression and 3-way merge', () => {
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

      const conflictBody = postMerge.bodyMarkdown.replace(
        'Editor Title Line',
        'Editor Overlapping Line',
      );
      const conflictRes = await vm.writeNote(rel, conflictBody, postMerge.contentHash);
      expect(conflictRes.status).toBe('conflict');
      if (conflictRes.status === 'conflict') {
        expect(conflictRes.diskBodyMarkdown).toContain('Disk Overlapping Line');
      }

      // 3. Persist chunk embedding & verify loadVectors restores it after vault reopen
      const wDb = index.getWriteDb();
      const firstChunk = wDb.prepare('SELECT text_hash FROM rag_chunks LIMIT 1').get() as {
        text_hash: string;
      };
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
});
