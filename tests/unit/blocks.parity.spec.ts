import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '@shared/markdown/frontmatter';
import { parseMarkdownAst } from '@shared/markdown/parse';
import { mdastToPm } from '@shared/markdown/mdastToPm';
import { computeBlocksFromMdast, computeBlocksFromPmDoc } from '@shared/markdown/blocks';

interface ParityCase {
  name: string;
  markdown: string;
  expectedNodeType: string;
  expectedExplicitAnchor?: string | null;
}

const CONSTRUCT_CASES: ParityCase[] = [
  {
    name: 'heading',
    markdown: '# Architecture Overview\n',
    expectedNodeType: 'heading',
  },
  {
    name: 'paragraph with wiki-links and marks',
    markdown: 'Review [[CRDT Merge Notes|CRDT]] and **bold** ==highlight==.\n',
    expectedNodeType: 'paragraph',
  },
  {
    name: 'blockquote',
    markdown: '> Quoted insight from [[Evergreen Notes]].\n',
    expectedNodeType: 'blockquote',
  },
  {
    name: 'callout (S-01)',
    markdown: '> [!note] Callout Title\n> Body line inside callout with **emphasis**.\n',
    expectedNodeType: 'callout',
  },
  {
    name: 'bullet list',
    markdown: '- First bullet\n  - Nested bullet\n- Second bullet\n',
    expectedNodeType: 'bulletList',
  },
  {
    name: 'ordered list',
    markdown: '1. Step one\n2. Step two\n',
    expectedNodeType: 'orderedList',
  },
  {
    name: 'task list',
    markdown: '- [x] Done task\n- [ ] Pending task\n',
    expectedNodeType: 'taskList',
  },
  {
    name: 'fenced code block',
    markdown: '```ts\nconst x = 1;\n```\n',
    expectedNodeType: 'codeBlock',
  },
  {
    name: 'GFM table',
    markdown: '| Col A | Col B |\n| --- | --- |\n| 1 | 2 |\n',
    expectedNodeType: 'table',
  },
  {
    name: 'database embed (S-01)',
    markdown: '![[Databases/Q1 Research Roadmap.folio.yaml]]\n',
    expectedNodeType: 'databaseEmbed',
  },
  {
    name: 'note embed (S-01)',
    markdown: '![[CRDT Merge Notes]]\n',
    expectedNodeType: 'noteEmbed',
  },
  {
    name: 'image embed (S-02)',
    markdown: '![[Attachments/diagram.png|Architecture]]\n',
    expectedNodeType: 'image',
  },
  {
    name: 'html block',
    markdown: '<div data-test="1">Raw</div>\n',
    expectedNodeType: 'htmlBlock',
  },
  {
    name: 'CJK + English mixed paragraph',
    markdown: '本地优先架构 combines SQLite FTS5 with 中文检索 seamlessly.\n',
    expectedNodeType: 'paragraph',
  },
  {
    name: 'explicit ^anchor',
    markdown: 'Anchor target sentence here. ^sync-invariant-1\n',
    expectedNodeType: 'paragraph',
    expectedExplicitAnchor: 'sync-invariant-1',
  },
];

describe('BlockId parity between mdast and ProseMirror JSON (S-01)', () => {
  it.each(CONSTRUCT_CASES)(
    'produces identical (blockId, plainText, nodeType) for $name',
    ({ markdown, expectedNodeType, expectedExplicitAnchor }) => {
      const ast = parseMarkdownAst(markdown);
      const pm = mdastToPm(ast);
      const astBlocks = computeBlocksFromMdast(ast);
      const pmBlocks = computeBlocksFromPmDoc(pm);

      expect(astBlocks.length).toBeGreaterThanOrEqual(1);
      expect(pmBlocks.map((b) => [b.blockId, b.plainText, b.nodeType])).toEqual(
        astBlocks.map((b) => [b.blockId, b.plainText, b.nodeType]),
      );
      expect(astBlocks[0].nodeType).toBe(expectedNodeType);
      if (expectedExplicitAnchor) {
        expect(astBlocks[0].blockId).toBe(expectedExplicitAnchor);
        expect(astBlocks[0].explicitAnchor).toBe(expectedExplicitAnchor);
      }
    },
  );

  it('maintains full-document blockId parity across all roundtrip golden fixtures', () => {
    const dir = path.resolve('tests/fixtures/roundtrip');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
    expect(files.length).toBeGreaterThanOrEqual(3);

    for (const file of files) {
      const raw = fs.readFileSync(path.join(dir, file), 'utf8');
      const { body } = splitFrontmatter(raw);
      const ast = parseMarkdownAst(body);
      const pm = mdastToPm(ast);
      const astBlocks = computeBlocksFromMdast(ast);
      const pmBlocks = computeBlocksFromPmDoc(pm);

      expect(
        pmBlocks.map((b) => ({
          blockId: b.blockId,
          plainText: b.plainText,
          nodeType: b.nodeType,
          headingPath: b.headingPath,
          explicitAnchor: b.explicitAnchor,
        })),
      ).toEqual(
        astBlocks.map((b) => ({
          blockId: b.blockId,
          plainText: b.plainText,
          nodeType: b.nodeType,
          headingPath: b.headingPath,
          explicitAnchor: b.explicitAnchor,
        })),
      );
    }
  });
});
