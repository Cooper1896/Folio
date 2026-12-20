import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitFrontmatter, patchFrontmatterRaw, joinFrontmatter } from '@shared/markdown/frontmatter';
import { parseMarkdownAst } from '@shared/markdown/parse';
import { mdastToPm } from '@shared/markdown/mdastToPm';
import { pmToMdast } from '@shared/markdown/pmToMdast';
import { stringifyMarkdownAst } from '@shared/markdown/serialize';
import { computeBlocksFromMdast, computeBlocksFromPmDoc } from '@shared/markdown/blocks';
import { extractTagsFromText } from '@shared/markdown/tags';
import { parseWikiLinkInner } from '@shared/markdown/wikiLink';

const FIXTURE_DIR = path.resolve('tests/fixtures/roundtrip');

describe('frontmatter & AST round-trip', () => {
  it('preserves YAML comments and key order during property patch', () => {
    const raw = `title: Demo Note\n# Keep this comment\nstatus: Backlog\nprogress: 10`;
    const patched = patchFrontmatterRaw(raw, { status: 'Review', progress: 85 });
    expect(patched.rawFrontmatter).toContain('# Keep this comment');
    expect(patched.data.status).toBe('Review');
    expect(patched.data.progress).toBe(85);
    const joined = joinFrontmatter(patched.rawFrontmatter, '# Demo Note\n\nBody text.\n');
    const reSplit = splitFrontmatter(joined);
    expect(reSplit.data.status).toBe('Review');
    expect(reSplit.body).toContain('Body text.');
  });

  it('maintains identical blockId parity between mdast and ProseMirror JSON', () => {
    const md = `# Local-First PKM\n\nParagraph referencing [[CRDT Merge Notes]] and **bold** text.\n\nTombstone compaction must wait for vector clocks.\n\n- [x] Done task\n- [ ] Open task\n`;
    const ast = parseMarkdownAst(md);
    const pm = mdastToPm(ast);
    const astBlocks = computeBlocksFromMdast(ast);
    const pmBlocks = computeBlocksFromPmDoc(pm);
    expect(pmBlocks.map((b) => [b.blockId, b.plainText])).toEqual(
      astBlocks.map((b) => [b.blockId, b.plainText]),
    );

    const roundTripped = stringifyMarkdownAst(pmToMdast(pm));
    expect(roundTripped).toContain('[[CRDT Merge Notes]]');
    expect(roundTripped).toContain('- [x] Done task');
  });

  it('parses wiki-links with aliases, headings, and block refs', () => {
    expect(parseWikiLinkInner('CRDT Merge Notes#Key Invariants|Invariants')).toMatchObject({
      targetStem: 'CRDT Merge Notes',
      targetHeading: 'Key Invariants',
      targetBlockRef: null,
      alias: 'Invariants',
      displayText: 'Invariants',
    });
    expect(parseWikiLinkInner('Note#^abc-123')).toMatchObject({
      targetStem: 'Note',
      targetBlockRef: 'abc-123',
      targetHeading: null,
    });
  });

  it('extracts inline Latin and CJK tags while ignoring hex colors', () => {
    const tags = extractTagsFromText('Notes on #local-first, #知识图谱 and color #4F46E5.');
    expect(tags).toEqual(['local-first', '知识图谱']);
  });

  it('converts standalone and inline ![[image.*]] embeds to ProseMirror image nodes (S-02)', () => {
    const md = `![[Attachments/diagram.png]]\n\nInline ![[assets/photo.webp|Diagram Alt]] here.\n`;
    const pm = mdastToPm(parseMarkdownAst(md));
    expect(pm.content?.[0]).toEqual({
      type: 'image',
      attrs: { src: 'Attachments/diagram.png', alt: 'Attachments/diagram.png', title: null },
    });
    const inlineImg = pm.content?.[1]?.content?.find((n) => n.type === 'image');
    expect(inlineImg).toEqual({
      type: 'image',
      attrs: { src: 'assets/photo.webp', alt: 'Diagram Alt', title: null },
    });
  });

  const fixtureFiles = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.md')).sort();

  it.each(fixtureFiles)('round-trips golden fixture %s idempotently', (filename) => {
    const raw = fs.readFileSync(path.join(FIXTURE_DIR, filename), 'utf8');
    const split = splitFrontmatter(raw);
    expect(split.hasFrontmatter).toBe(true);

    const ast1 = parseMarkdownAst(split.body);
    const pm1 = mdastToPm(ast1);
    const md1 = stringifyMarkdownAst(pmToMdast(pm1));

    const ast2 = parseMarkdownAst(md1);
    const pm2 = mdastToPm(ast2);
    const md2 = stringifyMarkdownAst(pmToMdast(pm2));

    expect(md2).toBe(md1);
    const stripLines = (blocks: ReturnType<typeof computeBlocksFromMdast>) =>
      blocks.map(({ blockId, explicitAnchor, ordinal, nodeType, headingPath, plainText }) => ({
        blockId,
        explicitAnchor,
        ordinal,
        nodeType,
        headingPath,
        plainText,
      }));
    expect(stripLines(computeBlocksFromMdast(ast2))).toEqual(stripLines(computeBlocksFromMdast(ast1)));
    expect(pm2).toEqual(pm1);
  });
});
