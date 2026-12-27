import type { RootContent } from 'mdast';
import { isImageEmbedTarget, parseWikiLinkInner, tokenizeInlineSyntax } from './wikiLink';

interface GenericNode {
  type: string;
  value?: string;
  text?: string;
  children?: GenericNode[];
  attrs?: Record<string, unknown>;
  alt?: string | null;
}

export function extractPlainTextFromMdast(node: RootContent | GenericNode): string {
  const n = node as GenericNode;
  if (n.type === 'wikiLink' && typeof n.value === 'string') {
    return parseWikiLinkInner(n.value, false).displayText;
  }
  if (n.type === 'noteEmbed' || n.type === 'databaseEmbed') {
    return '';
  }
  if (n.type === 'break') return '\n';
  if (typeof n.value === 'string') {
    if (n.type === 'yaml') return '';
    // Inline HTML contributes its raw markup to block plain text so mdast and PM
    // block ids stay in parity (block-level html is filtered out in blocks.ts).
    if (n.type === 'html') return n.value;
    if (n.type === 'text') {
      return tokenizeInlineSyntax(n.value)
        .map((tok) => {
          if (tok.type === 'text') return tok.value;
          if (tok.type === 'highlight') return tok.value;
          if (tok.type === 'wikiLink') return parseWikiLinkInner(tok.value, false).displayText;
          if (tok.type === 'noteEmbed' && isImageEmbedTarget(tok.target ?? tok.value)) {
            return tok.alias ?? tok.target ?? tok.value;
          }
          return '';
        })
        .join('');
    }
    return n.value;
  }
  if (n.type === 'image') {
    return n.alt || (n as { url?: string }).url || '';
  }
  if (Array.isArray(n.children)) {
    return n.children.map((child) => extractPlainTextFromMdast(child)).join('');
  }
  return '';
}

export function extractPlainTextFromPmNode(node: GenericNode): string {
  if (node.type === 'wikiLink') {
    const rawTarget = String(node.attrs?.rawTarget ?? '');
    const alias = node.attrs?.alias ? String(node.attrs.alias) : null;
    return parseWikiLinkInner(alias ? `${rawTarget}|${alias}` : rawTarget, false).displayText;
  }
  if (node.type === 'noteEmbed' || node.type === 'databaseEmbed' || node.type === 'htmlBlock') {
    return '';
  }
  if (node.type === 'htmlInline') return String(node.attrs?.raw ?? '');
  if (node.type === 'image') {
    return (node.attrs?.alt ? String(node.attrs.alt) : '') || (node.attrs?.src ? String(node.attrs.src) : '');
  }
  if (node.type === 'hardBreak') return '\n';
  if (typeof node.text === 'string') return node.text;
  if (Array.isArray(node.children)) {
    return node.children.map((child) => extractPlainTextFromPmNode(child)).join('');
  }
  // TipTap JSON uses `content`
  const content = (node as unknown as { content?: GenericNode[] }).content;
  if (Array.isArray(content)) {
    return content.map((child) => extractPlainTextFromPmNode(child)).join('');
  }
  return '';
}
