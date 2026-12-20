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
import { schemaSql } from './helpers';

describe('SQLite schema migrations and pragmas', () => {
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
});
