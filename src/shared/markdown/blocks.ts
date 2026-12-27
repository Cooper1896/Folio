import type { Blockquote, PhrasingContent, Root, RootContent } from 'mdast';
import { parseCalloutHeader } from './callout';
import { extractPlainTextFromMdast, extractPlainTextFromPmNode } from './plaintext';
import { isImageEmbedTarget } from './wikiLink';

export interface DeterministicBlock {
  blockId: string;
  explicitAnchor: string | null;
  ordinal: number;
  nodeType: string;
  headingPath: string;
  plainText: string;
  lineStart: number;
  lineEnd: number;
}

export function fnv1a32Base36(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const EXPLICIT_ANCHOR_RE = /\s+\^([A-Za-z0-9-]+)$/;

export function normalizeBlockText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function mapMdastNodeType(node: RootContent): string {
  switch (node.type) {
    case 'paragraph':
      return 'paragraph';
    case 'heading':
      return 'heading';
    case 'blockquote':
      return 'blockquote';
    case 'code':
      return 'codeBlock';
    case 'html':
      return 'htmlBlock';
    case 'table':
      return 'table';
    case 'list': {
      const hasTask = node.children.some((item) => typeof item.checked === 'boolean');
      if (hasTask) return 'taskList';
      return node.ordered ? 'orderedList' : 'bulletList';
    }
    default:
      return node.type;
  }
}

export function computeBlockId(
  nodeType: string,
  plainText: string,
  seenCounts: Map<string, number>,
): { blockId: string; explicitAnchor: string | null } {
  if (nodeType !== 'codeBlock' && nodeType !== 'htmlBlock') {
    const anchorMatch = EXPLICIT_ANCHOR_RE.exec(plainText.trim());
    if (anchorMatch) {
      return { blockId: anchorMatch[1], explicitAnchor: anchorMatch[1] };
    }
  }
  const canonical = `${nodeType}\u0000${normalizeBlockText(plainText)}`;
  const h = fnv1a32Base36(canonical);
  const key = `${nodeType}:${h}`;
  const occurrence = seenCounts.get(key) ?? 0;
  seenCounts.set(key, occurrence + 1);
  return { blockId: `b_${h}_${occurrence}`, explicitAnchor: null };
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-_]/gu, '')
    .replace(/\s+/g, '-');
}

function extractCalloutBodyText(blockquote: Blockquote): { isCallout: boolean; plainText: string } {
  const first = blockquote.children[0];
  if (first && first.type === 'paragraph') {
    const firstChild = first.children[0];
    if (firstChild && firstChild.type === 'text') {
      const lines = firstChild.value.split('\n');
      const header = parseCalloutHeader(lines[0]);
      if (header) {
        const restFirstText = lines.slice(1).join('\n');
        const remainingInline: PhrasingContent[] = [];
        if (restFirstText.trim()) {
          remainingInline.push({ type: 'text', value: restFirstText });
        }
        for (const sib of first.children.slice(1)) {
          if (sib.type === 'break' && remainingInline.length === 0) continue;
          remainingInline.push(sib);
        }
        const firstParaText = remainingInline.map((c) => extractPlainTextFromMdast(c)).join('');
        const restBlocksText = blockquote.children
          .slice(1)
          .map((blk) => extractPlainTextFromMdast(blk))
          .join('');
        return { isCallout: true, plainText: firstParaText + restBlocksText };
      }
    }
  }
  return { isCallout: false, plainText: '' };
}

export function computeBlocksFromMdast(root: Root): DeterministicBlock[] {
  const blocks: DeterministicBlock[] = [];
  const seenCounts = new Map<string, number>();
  const headingStack: Array<{ level: number; text: string }> = [];
  let ordinal = 0;

  for (const child of root.children) {
    if (child.type === 'yaml' || child.type === 'thematicBreak') continue;
    let nodeType = mapMdastNodeType(child);
    let rawPlainText: string;

    if (child.type === 'html') {
      // Block-level raw HTML keeps empty plain text, matching the PM htmlBlock node.
      // (Inline HTML lives inside paragraphs and is handled by extractPlainTextFromMdast.)
      rawPlainText = '';
    } else if (child.type === 'paragraph' && child.children.length === 1 && child.children[0].type === 'text') {
      const trimmed = child.children[0].value.trim();
      const embedMatch = /^!\[\[([^[\]\n]+?)\]\]$/.exec(trimmed);
      if (embedMatch) {
        const inner = embedMatch[1].trim();
        const pipeIdx = inner.indexOf('|');
        const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() || null : null;
        if (target.toLowerCase().endsWith('.folio.yaml')) {
          nodeType = 'databaseEmbed';
          rawPlainText = '';
        } else if (isImageEmbedTarget(target)) {
          nodeType = 'image';
          rawPlainText = alias ?? target;
        } else {
          nodeType = 'noteEmbed';
          rawPlainText = '';
        }
      } else {
        rawPlainText = extractPlainTextFromMdast(child);
      }
    } else if (child.type === 'paragraph' && child.children.length === 1 && child.children[0].type === 'image') {
      const img = child.children[0];
      nodeType = 'image';
      rawPlainText = img.alt || img.url || '';
    } else if (nodeType === 'blockquote' && child.type === 'blockquote') {
      const callout = extractCalloutBodyText(child);
      if (callout.isCallout) {
        nodeType = 'callout';
        rawPlainText = callout.plainText;
      } else {
        rawPlainText = extractPlainTextFromMdast(child);
      }
    } else {
      rawPlainText = extractPlainTextFromMdast(child);
    }

    const plainText = normalizeBlockText(rawPlainText);
    const { blockId, explicitAnchor } = computeBlockId(nodeType, plainText, seenCounts);

    if (child.type === 'heading') {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= child.depth) {
        headingStack.pop();
      }
      headingStack.push({ level: child.depth, text: plainText });
    }

    const headingPath = headingStack.map((h) => h.text).join(' > ');
    blocks.push({
      blockId,
      explicitAnchor,
      ordinal: ordinal++,
      nodeType,
      headingPath,
      plainText,
      lineStart: child.position?.start.line ?? 0,
      lineEnd: child.position?.end.line ?? 0,
    });
  }

  return blocks;
}

interface PmJsonNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmJsonNode[];
  text?: string;
}

export function computeBlocksFromPmDoc(doc: PmJsonNode): DeterministicBlock[] {
  const content = doc.content ?? [];
  if (
    content.length === 0 ||
    (content.length === 1 &&
      content[0].type === 'paragraph' &&
      normalizeBlockText(extractPlainTextFromPmNode(content[0])) === '')
  ) {
    return [];
  }

  const blocks: DeterministicBlock[] = [];
  const seenCounts = new Map<string, number>();
  const headingStack: Array<{ level: number; text: string }> = [];
  let ordinal = 0;

  for (const child of content) {
    if (child.type === 'horizontalRule') continue;
    const nodeType = child.type;
    const plainText = normalizeBlockText(extractPlainTextFromPmNode(child));
    const { blockId, explicitAnchor } = computeBlockId(nodeType, plainText, seenCounts);

    if (child.type === 'heading') {
      const level = Number(child.attrs?.level ?? 1);
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: plainText });
    }

    blocks.push({
      blockId,
      explicitAnchor,
      ordinal: ordinal++,
      nodeType,
      headingPath: headingStack.map((h) => h.text).join(' > '),
      plainText,
      lineStart: 0,
      lineEnd: 0,
    });
  }

  return blocks;
}
