import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import type { Root } from 'mdast';

const parser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkFrontmatter, ['yaml']);

export function parseMarkdownAst(markdown: string): Root {
  const normalized = markdown.replace(/^\uFEFF/, '');
  return parser.parse(normalized) as Root;
}
