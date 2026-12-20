import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { retryAsync } from '../util/retry';
import { getNodeErrorCode } from '../util/result';
import { createLogger } from '../util/logger';

const log = createLogger('atomicWrite');
const LOCK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const mutexMap = new Map<string, Promise<void>>();

export async function withPathMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = mutexMap.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((res) => {
    release = res;
  });
  const chained = prev.then(() => next);
  mutexMap.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (mutexMap.get(key) === chained) {
      mutexMap.delete(key);
    }
  }
}

export async function atomicWriteFileUnlocked(
  vaultRoot: string,
  destPath: string,
  data: Buffer,
): Promise<void> {
  const tmpDir = path.join(vaultRoot, '.folio', 'tmp');
  await fs.mkdir(tmpDir, { recursive: true });
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  const tmpPath = path.join(tmpDir, `${randomUUID()}.tmp`);
  const fh = await fs.open(tmpPath, 'w');
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }

  try {
    await retryAsync(() => fs.rename(tmpPath, destPath), {
      retries: 6,
      delaysMs: [15, 30, 60, 120, 240, 480],
      isRetryable: (err) => {
        const code = getNodeErrorCode(err);
        return code !== undefined && LOCK_CODES.has(code);
      },
    });
    return;
  } catch (renameErr) {
    const code = getNodeErrorCode(renameErr);
    // Step C: in-place fallback for cloud-pinned handles on Windows/OneDrive
    if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') {
      log.warn(`atomicWrite rename failed (${code}), attempting in-place write fallback for ${destPath}`);
      await fs.unlink(tmpPath).catch(() => undefined);
      const destFh = await fs.open(destPath, 'r+').catch(async () => fs.open(destPath, 'w'));
      try {
        await destFh.write(data, 0, data.length, 0);
        await destFh.truncate(data.length);
        await destFh.sync();
      } finally {
        await destFh.close();
      }
      return;
    }
    await fs.unlink(tmpPath).catch(() => undefined);
    throw renameErr;
  }
}

export async function atomicWriteFile(
  vaultRoot: string,
  destPath: string,
  data: Buffer,
  mutexKey: string,
): Promise<void> {
  return withPathMutex(mutexKey, () => atomicWriteFileUnlocked(vaultRoot, destPath, data));
}
