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
import { buildLocalGraph } from '@main/index/graphQuery';
import { indexSampleVaultInto, schemaSql } from './helpers';

describe('Wiki-link resolution and backlink graph rules', () => {
  it('resolves outbound wiki links into backlinks for the sample vault', () => {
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

    const blCount = (
      db.prepare('SELECT count(*) AS c FROM wiki_links WHERE resolved_path_key IS NOT NULL').get() as {
        c: number;
      }
    ).c;
    expect(blCount).toBeGreaterThan(8);
    db.close();
  });

  it('excludes 2-hop neighbours from the 1-hop local graph (I-08)', () => {
    const { db } = openWriteDatabase(':memory:', schemaSql);
    try {
      const hubBuf = Buffer.from('# Hub\n\nLinks to [[Hop1]].\n', 'utf8');
      const hop1Buf = Buffer.from('# Hop1\n\nLinks to [[Hop2]].\n', 'utf8');
      const hop2Buf = Buffer.from('# Hop2\n\nFar away leaf.\n', 'utf8');
      indexNoteInDb(db, {
        relPath: 'g/Hub.md',
        buffer: hubBuf,
        sizeBytes: hubBuf.length,
        mtimeMs: Date.now(),
      });
      indexNoteInDb(db, {
        relPath: 'g/Hop1.md',
        buffer: hop1Buf,
        sizeBytes: hop1Buf.length,
        mtimeMs: Date.now(),
      });
      indexNoteInDb(db, {
        relPath: 'g/Hop2.md',
        buffer: hop2Buf,
        sizeBytes: hop2Buf.length,
        mtimeMs: Date.now(),
      });
      reResolveAllLinks(db);

      const local = buildLocalGraph(db, 'g/hub.md', false);
      expect(local.nodes.map((n) => n.title).sort()).toEqual(['Hop1', 'Hub']);
    } finally {
      db.close();
    }
  });
});
