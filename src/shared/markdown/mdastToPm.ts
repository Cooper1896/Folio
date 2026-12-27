import type { Root, RootContent, PhrasingContent, BlockContent, DefinitionContent, ListItem } from 'mdast';
import { parseCalloutHeader } from './callout';
import { isImageEmbedTarget, tokenizeInlineSyntax } from './wikiLink';

export interface PmMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  marks?: PmMark[];
  text?: string;
}

function pushTextWithTokens(out: PmNode[], value: string, marks: PmMark[]): void {
  const tokens = tokenizeInlineSyntax(value);
  for (const tok of tokens) {
    if (tok.type === 'text') {
      if (!tok.value) continue;
      const node: PmNode = { type: 'text', text: tok.value };
      if (marks.length > 0) node.marks = [...marks];
      out.push(node);
    } else if (tok.type === 'wikiLink') {
      out.push({
        type: 'wikiLink',
        attrs: {
          rawTarget: tok.target ?? tok.value,
          alias: tok.alias ?? null,
        },
      });
    } else if (tok.type === 'highlight') {
      const nextMarks = [...marks, { type: 'highlight' }];
      out.push({
        type: 'text',
        text: tok.value,
        marks: nextMarks,
      });
    } else if (tok.type === 'noteEmbed' || tok.type === 'databaseEmbed') {
      const target = tok.target ?? tok.value;
      if (tok.type === 'noteEmbed' && isImageEmbedTarget(target)) {
        out.push({
          type: 'image',
          attrs: {
            src: target.split('#')[0].trim(),
            alt: tok.alias ?? target,
            title: null,
          },
        });
      } else {
        // Inline occurrence kept as wikiLink fallback if inside phrasing context
        out.push({
          type: 'wikiLink',
          attrs: {
            rawTarget: target,
            alias: tok.alias ?? null,
          },
        });
      }
    }
  }
}

function convertInline(nodes: PhrasingContent[], marks: PmMark[] = []): PmNode[] {
  const out: PmNode[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        pushTextWithTokens(out, node.value, marks);
        break;
      case 'strong':
        out.push(...convertInline(node.children, [...marks, { type: 'bold' }]));
        break;
      case 'emphasis':
        out.push(...convertInline(node.children, [...marks, { type: 'italic' }]));
        break;
      case 'delete':
        out.push(...convertInline(node.children, [...marks, { type: 'strike' }]));
        break;
      case 'inlineCode': {
        const codeNode: PmNode = { type: 'text', text: node.value };
        codeNode.marks = [...marks, { type: 'code' }];
        out.push(codeNode);
        break;
      }
      case 'link':
        out.push(
          ...convertInline(node.children, [
            ...marks,
            { type: 'link', attrs: { href: node.url, title: node.title ?? null } },
          ]),
        );
        break;
      case 'break':
        out.push({ type: 'hardBreak' });
        break;
      case 'image':
        out.push({
          type: 'image',
          attrs: { src: node.url, alt: node.alt ?? '', title: node.title ?? null },
        });
        break;
      case 'html':
        // Inline raw HTML (e.g. `<span class="badge">`, `<br>`) must stay a raw node so
        // serialization writes it back verbatim instead of escaping it as text (D-3).
        out.push({ type: 'htmlInline', attrs: { raw: node.value } });
        break;
      default:
        break;
    }
  }
  return out;
}

function convertParagraph(node: { children: PhrasingContent[] }): PmNode | PmNode[] {
  // Unwrap standalone standard Markdown image `![alt](url)` to top-level block `image` node
  if (node.children.length === 1 && node.children[0].type === 'image') {
    const img = node.children[0];
    return {
      type: 'image',
      attrs: { src: img.url, alt: img.alt ?? '', title: img.title ?? null },
    };
  }

  // Detect standalone block embeds like `![[Databases/Linked Literature.folio.yaml]]`, `![[image.png]]`, or `![[Note]]`
  if (node.children.length === 1 && node.children[0].type === 'text') {
    const trimmed = node.children[0].value.trim();
    const embedMatch = /^!\[\[([^[\]\n]+?)\]\]$/.exec(trimmed);
    if (embedMatch) {
      const inner = embedMatch[1].trim();
      const pipeIdx = inner.indexOf('|');
      const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
      const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() || null : null;
      if (target.toLowerCase().endsWith('.folio.yaml')) {
        return {
          type: 'databaseEmbed',
          attrs: { relPath: target },
        };
      }
      if (isImageEmbedTarget(target)) {
        return {
          type: 'image',
          attrs: {
            src: target.split('#')[0].trim(),
            alt: alias ?? target,
            title: null,
          },
        };
      }
      return {
        type: 'noteEmbed',
        attrs: { rawTarget: target },
      };
    }
  }

  const content = convertInline(node.children);
  return content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' };
}

function convertListItem(item: ListItem, isTask: boolean): PmNode {
  const children: PmNode[] = [];
  for (const c of item.children) {
    const converted = convertBlock(c);
    if (Array.isArray(converted)) children.push(...converted);
    else if (converted) children.push(converted);
  }
  if (children.length === 0) {
    children.push({ type: 'paragraph' });
  }
  if (isTask) {
    return {
      type: 'taskItem',
      attrs: { checked: Boolean(item.checked) },
      content: children,
    };
  }
  return {
    type: 'listItem',
    content: children,
  };
}

function convertBlock(node: RootContent | BlockContent | DefinitionContent): PmNode | PmNode[] | null {
  switch (node.type) {
    case 'yaml':
      return null;
    case 'paragraph':
      return convertParagraph(node);
    case 'heading': {
      const content = convertInline(node.children);
      return {
        type: 'heading',
        attrs: { level: node.depth },
        ...(content.length > 0 ? { content } : {}),
      };
    }
    case 'thematicBreak':
      return { type: 'horizontalRule' };
    case 'code':
      return {
        type: 'codeBlock',
        attrs: { language: node.lang ?? null },
        ...(node.value ? { content: [{ type: 'text', text: node.value }] } : {}),
      };
    case 'html':
      return {
        type: 'htmlBlock',
        attrs: { raw: node.value },
      };
    case 'blockquote': {
      // Check Obsidian callout header on first paragraph line
      const first = node.children[0];
      if (first && first.type === 'paragraph') {
        const firstChild = first.children[0];
        if (firstChild && firstChild.type === 'text') {
          const lines = firstChild.value.split('\n');
          const header = parseCalloutHeader(lines[0]);
          if (header) {
            const bodyChildren: PmNode[] = [];
            const restFirstText = lines.slice(1).join('\n');
            const remainingInline: PhrasingContent[] = [];
            if (restFirstText.trim()) {
              remainingInline.push({ type: 'text', value: restFirstText });
            }
            for (const sib of first.children.slice(1)) {
              if (sib.type === 'break' && remainingInline.length === 0) continue;
              remainingInline.push(sib);
            }
            if (remainingInline.length > 0) {
              const p = convertParagraph({ children: remainingInline });
              if (Array.isArray(p)) bodyChildren.push(...p);
              else bodyChildren.push(p);
            }
            for (const blk of node.children.slice(1)) {
              const converted = convertBlock(blk);
              if (Array.isArray(converted)) bodyChildren.push(...converted);
              else if (converted) bodyChildren.push(converted);
            }
            if (bodyChildren.length === 0) bodyChildren.push({ type: 'paragraph' });
            return {
              type: 'callout',
              attrs: {
                calloutType: header.calloutType,
                title: header.title,
              },
              content: bodyChildren,
            };
          }
        }
      }
      const inner: PmNode[] = [];
      for (const blk of node.children) {
        const converted = convertBlock(blk);
        if (Array.isArray(converted)) inner.push(...converted);
        else if (converted) inner.push(converted);
      }
      if (inner.length === 0) inner.push({ type: 'paragraph' });
      return { type: 'blockquote', content: inner };
    }
    case 'list': {
      const isTaskList = node.children.some((li) => typeof li.checked === 'boolean');
      const items = node.children.map((li) => convertListItem(li, isTaskList));
      if (isTaskList) {
        return { type: 'taskList', content: items };
      }
      if (node.ordered) {
        return {
          type: 'orderedList',
          attrs: { start: node.start ?? 1 },
          content: items,
        };
      }
      return { type: 'bulletList', content: items };
    }
    case 'table': {
      const rows: PmNode[] = node.children.map((row, rowIdx) => ({
        type: 'tableRow',
        content: row.children.map((cell) => {
          const inline = convertInline(cell.children);
          return {
            type: rowIdx === 0 ? 'tableHeader' : 'tableCell',
            attrs: { colspan: 1, rowspan: 1, colwidth: null },
            content: [inline.length > 0 ? { type: 'paragraph', content: inline } : { type: 'paragraph' }],
          };
        }),
      }));
      return { type: 'table', content: rows };
    }
    default:
      return null;
  }
}

export function mdastToPm(root: Root): PmNode {
  const content: PmNode[] = [];
  for (const child of root.children) {
    const converted = convertBlock(child);
    if (Array.isArray(converted)) content.push(...converted);
    else if (converted) content.push(converted);
  }
  if (content.length === 0) {
    content.push({ type: 'paragraph' });
  }
  return { type: 'doc', content };
}
