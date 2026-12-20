import { SELF_WRITE_TTL_MS } from '@shared/constants';

interface SelfWriteEntry {
  hash: string;
  expiresAt: number;
}

export class SelfWriteRegistry {
  private entries = new Map<string, SelfWriteEntry[]>();
  private suppressedUnlinks = new Map<string, number>();

  register(pathKey: string, hash: string, ttlMs = SELF_WRITE_TTL_MS): void {
    const now = Date.now();
    this.pruneKey(pathKey, now);
    const list = this.entries.get(pathKey) ?? [];
    list.push({ hash, expiresAt: now + ttlMs });
    this.entries.set(pathKey, list);
  }

  consumeIfSelfWrite(pathKey: string, diskHash: string): boolean {
    const now = Date.now();
    this.pruneKey(pathKey, now);
    const list = this.entries.get(pathKey);
    if (!list || list.length === 0) return false;
    const idx = list.findIndex((e) => e.hash === diskHash);
    if (idx === -1) return false;
    list.splice(idx, 1);
    if (list.length === 0) {
      this.entries.delete(pathKey);
    }
    return true;
  }

  registerUnlinkSuppression(pathKey: string, ttlMs = SELF_WRITE_TTL_MS): void {
    this.suppressedUnlinks.set(pathKey, Date.now() + ttlMs);
  }

  consumeIfUnlinkSuppressed(pathKey: string): boolean {
    const expiresAt = this.suppressedUnlinks.get(pathKey);
    if (expiresAt === undefined) return false;
    this.suppressedUnlinks.delete(pathKey);
    return expiresAt > Date.now();
  }

  clear(): void {
    this.entries.clear();
    this.suppressedUnlinks.clear();
  }

  private pruneKey(pathKey: string, now: number): void {
    const list = this.entries.get(pathKey);
    if (!list) return;
    const filtered = list.filter((e) => e.expiresAt > now);
    if (filtered.length === 0) {
      this.entries.delete(pathKey);
    } else {
      this.entries.set(pathKey, filtered);
    }
  }
}
