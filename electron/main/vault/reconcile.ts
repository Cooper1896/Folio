import fs from 'node:fs/promises';
import path from 'node:path';
import { IGNORED_BASENAMES, IGNORED_DIRS, MAX_FILE_BYTES } from '@shared/constants';
import { isDatabasePath, isMarkdownPath, toPathKey, toRelFromAbs } from './paths';

export interface DiscoveredFile {
  relPath: string;
  pathKey: string;
  absPath: string;
  entryKind: 'note' | 'database';
  sizeBytes: number;
  mtimeMs: number;
}

export async function walkVaultFiles(vaultRoot: string): Promise<DiscoveredFile[]> {
  const results: DiscoveredFile[] = [];

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const name = entry.name;
      if (IGNORED_BASENAMES.has(name) || IGNORED_DIRS.has(name)) continue;
      if (name === '.folio') continue;
      if (name.startsWith('~$') || name.endsWith('.tmp') || name.endsWith('.swp')) continue;

      const absPath = path.join(dir, name);
      if (entry.isDirectory()) {
        await walk(absPath);
      } else if (entry.isFile()) {
        let relPath: string;
        try {
          relPath = toRelFromAbs(vaultRoot, absPath);
        } catch {
          continue;
        }
        const isDb = isDatabasePath(relPath);
        const isMd = isMarkdownPath(relPath);
        if (!isDb && !isMd) continue;

        try {
          const st = await fs.stat(absPath);
          if (st.size > MAX_FILE_BYTES) continue;
          results.push({
            relPath,
            pathKey: toPathKey(relPath),
            absPath,
            entryKind: isDb ? 'database' : 'note',
            sizeBytes: st.size,
            mtimeMs: Math.floor(st.mtimeMs),
          });
        } catch {
          continue;
        }
      }
    }
  }

  await walk(vaultRoot);
  return results;
}
