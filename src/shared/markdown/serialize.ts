import { unified } from 'unified';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import remarkStringify from 'remark-stringify';
import type { Root } from 'mdast';

const stringifier = unified()
  .use(remarkGfm)
  .use(remarkFrontmatter, ['yaml'])
  .use(remarkStringify, {
    bullet: '-',
    emphasis: '*',
    strong: '*',
    fence: '`',
    fences: true,
    rule: '-',
    listItemIndent: 'one',
  });

export function stringifyMarkdownAst(root: Root): string {
  const out = String(stringifier.stringify(root));
  // Preserve Obsidian [[wiki-links]] and ![[embeds]] without remark-stringify bracket escaping
  const segments = out.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  const restored = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg
        .replace(/\\\[\\\[/g, '[[')
        .replace(/\\\]\\\]/g, ']]')
        .replace(/\\\[\[/g, '[[')
        .replace(/\\\]\]/g, ']]');
    })
    .join('');
  return restored.replace(/\n{3,}/g, '\n\n');
}
