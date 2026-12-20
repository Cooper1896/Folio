import { describe, expect, it } from 'vitest';
import { resolveAnchor, type IndexedBlockText } from '@shared/anchors';
import { extractSentenceAtOffset } from '@shared/text/sentences';

const sampleBlocks: IndexedBlockText[] = [
  { blockId: 'b_1_0', ordinal: 0, flatText: 'Local-first apps stay fast offline.' },
  {
    blockId: 'b_2_0',
    ordinal: 1,
    flatText:
      'Tombstone garbage collection must wait until every peer acknowledges the vector clock. Keeping tombstones lightweight ensures vault size stays predictable.',
  },
  {
    blockId: 'b_3_0',
    ordinal: 2,
    flatText: '本地优先架构将纯文本 Markdown 作为唯一数据源。语义索引可以在离线环境下毫秒级检索。',
  },
];

describe('anchor resolution & CJK/Latin sentence segmentation', () => {
  it('resolves Tier 1 exact block match', () => {
    const hit = resolveAnchor(sampleBlocks, {
      blockId: 'b_2_0',
      quoteText: 'Tombstone garbage collection must wait until every peer acknowledges the vector clock.',
      prefix: '',
      suffix: ' Keeping tombstones',
    });
    expect(hit?.tier).toBe('exact-block');
    expect(hit?.blockOrdinal).toBe(1);
    expect(hit?.charFrom).toBe(0);
  });

  it('falls back to Tier 2 when blockId shifts', () => {
    const hit = resolveAnchor(sampleBlocks, {
      blockId: 'b_old_hash_0',
      quoteText: 'Keeping tombstones lightweight ensures vault size stays predictable.',
      prefix: 'vector clock. ',
      suffix: '',
    });
    expect(hit?.tier).toBe('exact-cross-block');
    expect(hit?.blockOrdinal).toBe(1);
  });

  it('falls back to Tier 3 fuzzy match on minor edits', () => {
    const hit = resolveAnchor(sampleBlocks, {
      blockId: 'b_old',
      quoteText: 'Tombstone garbage collection must wait until all peers acknowledge the vector clock.',
      prefix: '',
      suffix: '',
    });
    expect(hit?.tier).toBe('fuzzy');
    expect(hit?.score).toBeGreaterThanOrEqual(0.82);
  });

  it('returns null when sentence no longer exists (Tier 4 stale)', () => {
    const hit = resolveAnchor(sampleBlocks, {
      blockId: 'b_2_0',
      quoteText: 'A completely unrelated sentence removed from the document.',
      prefix: '',
      suffix: '',
    });
    expect(hit).toBeNull();
  });

  it('segments CJK sentences accurately', () => {
    const extracted = extractSentenceAtOffset(sampleBlocks[2].flatText, 30, 'b_3_0');
    expect(extracted?.quoteText).toContain('语义索引');
  });
});
