import path from 'node:path';
import fs from 'node:fs/promises';
import chokidar, { type FSWatcher } from 'chokidar';
import {
  IGNORED_BASENAMES,
  IGNORED_DIRS,
  WATCHER_DEBOUNCE_MS,
  RENAME_PAIR_WINDOW_MS,
} from '@shared/constants';
import { isDatabasePath, isMarkdownPath, toPathKey, toRelFromAbs } from './paths';
import { retryAsync } from '../util/retry';
import { getNodeErrorCode } from '../util/result';
import { sha256Hex } from '../util/hash';
import type { SelfWriteRegistry } from './selfWriteRegistry';

export type WatchedChange =
  | {
      kind: 'add' | 'change' | 'unlink';
      entryKind: 'note' | 'database';
      relPath: string;
      pathKey: string;
    }
  | {
      kind: 'rename';
      entryKind: 'note' | 'database';
      oldRelPath: string;
      newRelPath: string;
      oldPathKey: string;
      newPathKey: string;
    };

export interface WatcherCallbacks {
  onChanges: (changes: WatchedChange[]) => void;
  getKnownHash: (pathKey: string) => string | null;
}

interface PendingPairEntry {
  relPath: string;
  pathKey: string;
  entryKind: 'note' | 'database';
  timer: NodeJS.Timeout;
}

export class VaultWatcher {
  private watcher: FSWatcher | null = null;
  private pending = new Map<string, { event: 'add' | 'change' | 'unlink'; relPath: string; timer: NodeJS.Timeout }>();
  private pendingUnlinks = new Map<string, PendingPairEntry[]>();
  private pendingAdds = new Map<string, PendingPairEntry[]>();
  private flushQueue: WatchedChange[] = [];
  private batchTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly vaultRoot: string,
    private readonly selfWrites: SelfWriteRegistry,
    private readonly callbacks: WatcherCallbacks,
  ) {}

  start(): void {
    const ignored = (absPath: string): boolean => {
      const base = path.basename(absPath);
      if (IGNORED_BASENAMES.has(base)) return true;
      if (IGNORED_DIRS.has(base)) return true;
      if (base.startsWith('~$') || base.endsWith('.tmp') || base.endsWith('.swp')) return true;

      const rel = path.relative(this.vaultRoot, absPath).replace(/\\/g, '/');
      if (!rel || rel.startsWith('..')) return false;
      if (
        rel === '.folio/tmp' ||
        rel.startsWith('.folio/tmp/') ||
        rel.startsWith('.folio/index.db') ||
        rel.includes('.corrupt')
      ) {
        return true;
      }
      if (rel.startsWith('.folio/')) return true;
      return false;
    };

    this.watcher = chokidar.watch(this.vaultRoot, {
      ignoreInitial: true,
      persistent: true,
      depth: 30,
      ignored,
    });

    this.watcher
      .on('add', (p) => this.schedule('add', p))
      .on('change', (p) => this.schedule('change', p))
      .on('unlink', (p) => this.schedule('unlink', p));
  }

  async close(): Promise<void> {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    for (const list of this.pendingUnlinks.values()) {
      for (const u of list) clearTimeout(u.timer);
    }
    this.pendingUnlinks.clear();
    for (const list of this.pendingAdds.values()) {
      for (const a of list) clearTimeout(a.timer);
    }
    this.pendingAdds.clear();
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  private schedule(event: 'add' | 'change' | 'unlink', absPath: string): void {
    let relPath: string;
    try {
      relPath = toRelFromAbs(this.vaultRoot, absPath);
    } catch {
      return;
    }
    if (!isMarkdownPath(relPath) && !isDatabasePath(relPath)) return;

    const pathKey = toPathKey(relPath);
    const existing = this.pending.get(pathKey);
    let effectiveEvent = event;
    if (existing) {
      clearTimeout(existing.timer);
      if (existing.event === 'add' && event === 'change') {
        effectiveEvent = 'add';
      }
    }

    const timer = setTimeout(() => {
      this.pending.delete(pathKey);
      void this.handleEvent(effectiveEvent, relPath, pathKey, absPath);
    }, WATCHER_DEBOUNCE_MS);

    this.pending.set(pathKey, { event: effectiveEvent, relPath, timer });
  }

  private takePendingPair(
    map: Map<string, PendingPairEntry[]>,
    hash: string,
    entryKind: 'note' | 'database',
    excludePathKey: string,
  ): PendingPairEntry | null {
    const list = map.get(hash);
    if (!list || list.length === 0) return null;
    const idx = list.findIndex((item) => item.entryKind === entryKind && item.pathKey !== excludePathKey);
    if (idx === -1) return null;
    const [matched] = list.splice(idx, 1);
    if (list.length === 0) map.delete(hash);
    clearTimeout(matched.timer);
    return matched;
  }

  private flushPendingAddForPath(pathKey: string): void {
    for (const [hash, list] of this.pendingAdds.entries()) {
      const idx = list.findIndex((item) => item.pathKey === pathKey);
      if (idx !== -1) {
        const [item] = list.splice(idx, 1);
        if (list.length === 0) this.pendingAdds.delete(hash);
        clearTimeout(item.timer);
        this.emit({ kind: 'add', entryKind: item.entryKind, relPath: item.relPath, pathKey: item.pathKey });
        return;
      }
    }
  }

  private async handleEvent(
    event: 'add' | 'change' | 'unlink',
    relPath: string,
    pathKey: string,
    absPath: string,
  ): Promise<void> {
    const entryKind: 'note' | 'database' = isDatabasePath(relPath) ? 'database' : 'note';

    if (event === 'unlink') {
      if (this.selfWrites.consumeIfUnlinkSuppressed(pathKey)) {
        return;
      }
      const knownHash = this.callbacks.getKnownHash(pathKey);
      if (knownHash) {
        // Symmetric pairing: check if 'add' already arrived first (common on Windows)
        const pairedAdd = this.takePendingPair(this.pendingAdds, knownHash, entryKind, pathKey);
        if (pairedAdd) {
          this.emit({
            kind: 'rename',
            entryKind,
            oldRelPath: relPath,
            newRelPath: pairedAdd.relPath,
            oldPathKey: pathKey,
            newPathKey: pairedAdd.pathKey,
          });
          return;
        }

        const entry: PendingPairEntry = {
          relPath,
          pathKey,
          entryKind,
          timer: setTimeout(() => {
            const list = this.pendingUnlinks.get(knownHash);
            if (list) {
              const i = list.indexOf(entry);
              if (i !== -1) list.splice(i, 1);
              if (list.length === 0) this.pendingUnlinks.delete(knownHash);
            }
            this.emit({ kind: 'unlink', entryKind, relPath, pathKey });
          }, RENAME_PAIR_WINDOW_MS),
        };
        const list = this.pendingUnlinks.get(knownHash) ?? [];
        list.push(entry);
        this.pendingUnlinks.set(knownHash, list);
      } else {
        this.emit({ kind: 'unlink', entryKind, relPath, pathKey });
      }
      return;
    }

    let buf: Buffer;
    try {
      buf = await retryAsync(() => fs.readFile(absPath), {
        retries: 3,
        delaysMs: [20, 50, 120],
        isRetryable: (err) => {
          const code = getNodeErrorCode(err);
          return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
        },
      });
    } catch {
      // File disappeared before read
      return;
    }

    const diskHash = sha256Hex(buf);
    if (this.selfWrites.consumeIfSelfWrite(pathKey, diskHash)) {
      return;
    }

    if (event === 'add') {
      const pairedUnlink = this.takePendingPair(this.pendingUnlinks, diskHash, entryKind, pathKey);
      if (pairedUnlink) {
        this.emit({
          kind: 'rename',
          entryKind,
          oldRelPath: pairedUnlink.relPath,
          newRelPath: relPath,
          oldPathKey: pairedUnlink.pathKey,
          newPathKey: pathKey,
        });
        return;
      }

      // Buffer add briefly so a trailing Windows unlink can pair into a rename event
      const entry: PendingPairEntry = {
        relPath,
        pathKey,
        entryKind,
        timer: setTimeout(() => {
          const list = this.pendingAdds.get(diskHash);
          if (list) {
            const i = list.indexOf(entry);
            if (i !== -1) list.splice(i, 1);
            if (list.length === 0) this.pendingAdds.delete(diskHash);
          }
          this.emit({ kind: 'add', entryKind, relPath, pathKey });
        }, RENAME_PAIR_WINDOW_MS),
      };
      const list = this.pendingAdds.get(diskHash) ?? [];
      list.push(entry);
      this.pendingAdds.set(diskHash, list);
      return;
    }

    // Ensure any pending add for this path flushes before a subsequent change
    this.flushPendingAddForPath(pathKey);
    this.emit({ kind: event, entryKind, relPath, pathKey });
  }

  private emit(change: WatchedChange): void {
    this.flushQueue.push(change);
    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        const batch = this.flushQueue;
        this.flushQueue = [];
        this.batchTimer = null;
        if (batch.length > 0) this.callbacks.onChanges(batch);
      }, 40);
    }
  }
}
