import type { Root, RootContent, PhrasingContent, BlockContent, TableRow, TableCell } from 'mdast';
import { formatCalloutHeader, type CalloutType } from './callout';
import { formatWikiLinkMarkdown } from './wikiLink';
import type { PmNode, PmMark } from './mdastToPm';

function wrapMarks(base: PhrasingContent, marks: PmMark[] | undefined): PhrasingContent {
  if (!marks || marks.length === 0) return base;
  let current = base;
  // Code mark is innermost
  const hasCode = marks.some((m) => m.type === 'code');
  if (hasCode && current.type === 'text') {
    current = { type: 'inlineCode', value: current.value };
  }
  for (const mark of marks) {
    if (mark.type === 'code') continue;
    switch (mark.type) {
      case 'highlight':
        if (current.type === 'text') {
          current = { type: 'text', value: `==${current.value}==` };
        }
        break;
      case 'bold':
        current = { type: 'strong', children: [current] };
        break;
      case 'italic':
        current = { type: 'emphasis', children: [current] };
        break;
      case 'strike':
        current = { type: 'delete', children: [current] };
        break;
      case 'link':
        current = {
          type: 'link',
          url: String(mark.attrs?.href ?? ''),
          title: mark.attrs?.title ? String(mark.attrs.title) : null,
          children: [current],
        };
        break;
      default:
        break;
    }
  }
  return current;
}

function convertInlineNodes(nodes: PmNode[] | undefined): PhrasingContent[] {
  if (!nodes) return [];
  const out: PhrasingContent[] = [];
  for (const node of nodes) {
    if (node.type === 'text' && typeof node.text === 'string') {
      const base: PhrasingContent = { type: 'text', value: node.text };
      out.push(wrapMarks(base, node.marks));
    } else if (node.type === 'hardBreak') {
      out.push({ type: 'break' });
    } else if (node.type === 'wikiLink') {
      const rawTarget = String(node.attrs?.rawTarget ?? '');
      const alias = node.attrs?.alias ? String(node.attrs.alias) : null;
      out.push({ type: 'text', value: formatWikiLinkMarkdown(rawTarget, alias, false) });
    } else if (node.type === 'image') {
      out.push({
        type: 'image',
        url: String(node.attrs?.src ?? ''),
        alt: node.attrs?.alt ? String(node.attrs.alt) : '',
        title: node.attrs?.title ? String(node.attrs.title) : null,
      });
    } else if (node.type === 'htmlInline') {
      out.push({ type: 'html', value: String(node.attrs?.raw ?? '') });
    }
  }
  return out;
}

function convertBlockNode(node: PmNode): RootContent | null {
  switch (node.type) {
    case 'paragraph':
      return {
        type: 'paragraph',
        children: convertInlineNodes(node.content),
      };
    case 'heading': {
      const depth = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1))) as 1 | 2 | 3 | 4 | 5 | 6;
      return {
        type: 'heading',
        depth,
        children: convertInlineNodes(node.content),
      };
    }
    case 'horizontalRule':
      return { type: 'thematicBreak' };
    case 'codeBlock': {
      const text = (node.content ?? []).map((c) => c.text ?? '').join('');
      return {
        type: 'code',
        lang: node.attrs?.language ? String(node.attrs.language) : null,
        value: text,
      };
    }
    case 'htmlBlock':
      return {
        type: 'html',
        value: String(node.attrs?.raw ?? ''),
      };
    case 'databaseEmbed':
      return {
        type: 'paragraph',
        children: [{ type: 'text', value: `![[${String(node.attrs?.relPath ?? '')}]]` }],
      };
    case 'noteEmbed':
      return {
        type: 'paragraph',
        children: [{ type: 'text', value: `![[${String(node.attrs?.rawTarget ?? '')}]]` }],
      };
    case 'blockquote': {
      const children = (node.content ?? [])
        .map(convertBlockNode)
        .filter((x): x is BlockContent => x !== null);
      return {
        type: 'blockquote',
        children: children.length > 0 ? children : [{ type: 'paragraph', children: [] }],
      };
    }
    case 'callout': {
      const cType = String(node.attrs?.calloutType ?? 'note') as CalloutType;
      const title = String(node.attrs?.title ?? '');
      const headerText = formatCalloutHeader(cType, title);
      const bodyBlocks = (node.content ?? [])
        .map(convertBlockNode)
        .filter((x): x is BlockContent => x !== null);
      if (bodyBlocks.length > 0 && bodyBlocks[0].type === 'paragraph') {
        const firstP = bodyBlocks[0];
        firstP.children = [
          { type: 'text', value: `${headerText}\n` },
          ...firstP.children,
        ];
        return { type: 'blockquote', children: bodyBlocks };
      }
      return {
        type: 'blockquote',
        children: [{ type: 'paragraph', children: [{ type: 'text', value: headerText }] }, ...bodyBlocks],
      };
    }
    case 'bulletList':
      return {
        type: 'list',
        ordered: false,
        spread: false,
        children: (node.content ?? []).map((li) => ({
          type: 'listItem',
          spread: false,
          children: (li.content ?? [])
            .map(convertBlockNode)
            .filter((x): x is BlockContent => x !== null),
        })),
      };
    case 'orderedList':
      return {
        type: 'list',
        ordered: true,
        start: Number(node.attrs?.start ?? 1),
        spread: false,
        children: (node.content ?? []).map((li) => ({
          type: 'listItem',
          spread: false,
          children: (li.content ?? [])
            .map(convertBlockNode)
            .filter((x): x is BlockContent => x !== null),
        })),
      };
    case 'taskList':
      return {
        type: 'list',
        ordered: false,
        spread: false,
        children: (node.content ?? []).map((ti) => ({
          type: 'listItem',
          checked: Boolean(ti.attrs?.checked),
          spread: false,
          children: (ti.content ?? [])
            .map(convertBlockNode)
            .filter((x): x is BlockContent => x !== null),
        })),
      };
    case 'table': {
      const rows: TableRow[] = (node.content ?? []).map((tr) => ({
        type: 'tableRow',
        children: (tr.content ?? []).map((cell): TableCell => {
          const firstBlock = cell.content?.[0];
          const inline = firstBlock ? convertInlineNodes(firstBlock.content) : [];
          return {
            type: 'tableCell',
            children: inline,
          };
        }),
      }));
      return {
        type: 'table',
        children: rows,
      };
    }
    case 'image':
      return {
        type: 'paragraph',
        children: [
          {
            type: 'image',
            url: String(node.attrs?.src ?? ''),
            alt: node.attrs?.alt ? String(node.attrs.alt) : '',
            title: node.attrs?.title ? String(node.attrs.title) : null,
          },
        ],
      };
    default:
      return null;
  }
}

export function pmToMdast(doc: PmNode): Root {
  const children: RootContent[] = [];
  for (const child of doc.content ?? []) {
    const converted = convertBlockNode(child);
    if (converted) children.push(converted);
  }
  return { type: 'root', children };
}
