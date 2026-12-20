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

import { SelfWriteRegistry } from '@main/vault/selfWriteRegistry';
import { atomicWriteFile } from '@main/vault/atomicWrite';
import { detectConflictCanonicalStem, isConflictSiblingPair } from '@main/vault/cloudDetect';
import { VaultWatcher, type WatchedChange } from '@main/vault/watcher';
import { waitFor } from './helpers';

describe('Vault watcher self-write suppression and rename pairing', () => {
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
});
