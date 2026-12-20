import { describe, expect, it } from 'vitest';
import { extractTagsFromText, findInlineTags } from '@shared/markdown/tags';

describe('inline #tag extraction', () => {
  it('finds Latin and CJK tags and ignores hex colors', () => {
    expect(extractTagsFromText('Notes on #local-first, #知识图谱 and color #4F46E5.')).toEqual([
      'local-first',
      '知识图谱',
    ]);
  });

  it('lowercases tags and reports their character range', () => {
    const matches = findInlineTags('text #MixedCase more');
    expect(matches).toHaveLength(1);
    expect(matches[0].tag).toBe('mixedcase');
    expect(matches[0].start).toBe(5);
    expect(matches[0].end).toBe(15);
    expect('text #MixedCase more'.slice(matches[0].start, matches[0].end)).toBe('#MixedCase');
  });

  it('ignores numeric-only tags and bare hashes', () => {
    expect(extractTagsFromText('#123 and # and plain text')).toEqual([]);
  });

  it('does not treat a tag inside a word as a tag', () => {
    expect(extractTagsFromText('C#Programming and a#b')).toEqual([]);
  });

  it('deduplicates repeated tags', () => {
    expect(extractTagsFromText('#sync #sync #sync')).toEqual(['sync']);
  });

  it('supports slashes and dashes in tag names', () => {
    expect(extractTagsFromText('#sync-engine #deep/nested')).toEqual(['sync-engine', 'deep/nested']);
  });
});
