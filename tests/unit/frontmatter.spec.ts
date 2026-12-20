import { describe, expect, it } from 'vitest';
import {
  extractFrontmatterWikiLinks,
  joinFrontmatter,
  patchFrontmatterRaw,
  splitFrontmatter,
} from '@shared/markdown/frontmatter';

describe('frontmatter YAML parsing, patching, and preservation', () => {
  it('parses strings, dates, arrays, numbers, booleans, and strips UTF-8 BOM', () => {
    const md = `\uFEFF---\ntitle: Spec Note\ndate: 2026-12-20\ntags:\n  - pkm\n  - 知识图谱\nprogress: 42\npinned: true\ncustom_unknown: keep-me\n---\n\n# Body\n`;
    const split = splitFrontmatter(md);
    expect(split.hasFrontmatter).toBe(true);
    expect(split.data.title).toBe('Spec Note');
    expect(split.data.tags).toEqual(['pkm', '知识图谱']);
    expect(split.data.progress).toBe(42);
    expect(split.data.pinned).toBe(true);
    expect(split.data.custom_unknown).toBe('keep-me');
    expect(split.body.trim()).toBe('# Body');
  });

  it('preserves unknown keys, YAML comments, and supports deletions when patching', () => {
    const raw = `title: Alpha\n# preserve comment\nstatus: Backlog\ncustom_meta: v1\nobsolete: remove-me`;
    const patched = patchFrontmatterRaw(
      raw,
      { status: 'Done', tags: ['a', 'b'], progress: 100 },
      ['obsolete'],
    );
    expect(patched.rawFrontmatter).toContain('# preserve comment');
    expect(patched.data.custom_meta).toBe('v1');
    expect(patched.data.status).toBe('Done');
    expect(patched.data.tags).toEqual(['a', 'b']);
    expect(patched.data.obsolete).toBeUndefined();
  });

  it('handles notes without frontmatter and joins with CRLF/LF cleanly', () => {
    const noFm = splitFrontmatter('# Plain Heading\n\nBody');
    expect(noFm.hasFrontmatter).toBe(false);
    expect(noFm.data).toEqual({});
    expect(joinFrontmatter('', 'Body only')).toBe('Body only');

    const crlfJoined = joinFrontmatter('title: Test', 'Line 1\n', 'CRLF');
    expect(crlfJoined).toBe('---\r\ntitle: Test\r\n---\r\n\r\nLine 1\n');
  });

  it('extracts wiki-links from string and array frontmatter values', () => {
    const found = extractFrontmatterWikiLinks({
      parent: '[[Local-First PKM Architecture]]',
      relations: ['[[CRDT Merge Notes]]', 'not-a-link', '[[Evergreen Notes|Evergreen]]'],
      count: 3,
    });
    expect(found).toEqual([
      { key: 'parent', rawTarget: 'Local-First PKM Architecture' },
      { key: 'relations', rawTarget: 'CRDT Merge Notes' },
      { key: 'relations', rawTarget: 'Evergreen Notes|Evergreen' },
    ]);
  });
});
