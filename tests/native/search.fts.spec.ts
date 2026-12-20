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
import { reResolveAllLinks } from '@main/index/linkResolver';
import { searchVault } from '@main/index/search';
import { indexSampleVaultInto, schemaSql } from './helpers';

describe('FTS5 search, tag filtering and mixed CJK+Latin queries', () => {
  it('executes Latin + CJK FTS5 queries over the sample vault', () => {
    const { db } = openWriteDatabase(':memory:', schemaSql);
    indexSampleVaultInto(db);

    const zhBuf = Buffer.from('# 知识图谱架构\n\n本地优先同步引擎支持毫秒级语义检索。\n', 'utf8');
    indexNoteInDb(db, {
      relPath: '01 Architecture/知识图谱架构.md',
      buffer: zhBuf,
      sizeBytes: zhBuf.length,
      mtimeMs: Date.now(),
    });

    reResolveAllLinks(db);

    const latinHits = searchVault(db, 'tombstone', 'notes');
    expect(latinHits.length).toBeGreaterThanOrEqual(2);
    expect(latinHits[0].snippetHtml).toContain('<mark>');

    const cjkHits = searchVault(db, '本地优先同步', 'notes');
    expect(cjkHits.length).toBe(1);
    expect(cjkHits[0].title).toBe('知识图谱架构');

    db.close();
  });

  it('verifies SQL tag filtering and mixed CJK+Latin search (I-05)', () => {
    const { db } = openWriteDatabase(':memory:', schemaSql);
    try {
      // >45 untagged notes containing "sharedterm" so JS post-filtering after LIMIT 40 would have dropped the tagged note
      for (let i = 0; i < 45; i++) {
        const buf = Buffer.from(`# Untagged ${i}\n\nsharedterm sharedterm sharedterm ${i}\n`, 'utf8');
        indexNoteInDb(db, {
          relPath: `bulk/u-${i}.md`,
          buffer: buf,
          sizeBytes: buf.length,
          mtimeMs: Date.now(),
        });
      }
      const taggedBuf = Buffer.from(
        '# Tagged Target\n\n#specialtag\n\nOne mention of sharedterm and CRDT 知识图谱.\n',
        'utf8',
      );
      indexNoteInDb(db, {
        relPath: 'bulk/tagged.md',
        buffer: taggedBuf,
        sizeBytes: taggedBuf.length,
        mtimeMs: Date.now(),
      });
      reResolveAllLinks(db);

      const taggedHits = searchVault(db, 'sharedterm', 'notes', 'specialtag', 10);
      expect(taggedHits.map((h) => h.relPath)).toEqual(['bulk/tagged.md']);

      const mixedHits = searchVault(db, 'CRDT 知识图谱', 'notes');
      expect(mixedHits.map((h) => h.relPath)).toContain('bulk/tagged.md');
    } finally {
      db.close();
    }
  });
});
