export interface ParsedWikiLink {
  rawInner: string;
  targetStem: string;
  targetHeading: string | null;
  targetBlockRef: string | null;
  alias: string | null;
  isEmbed: boolean;
  displayText: string;
}

export function parseWikiLinkInner(rawInner: string, isEmbed = false): ParsedWikiLink {
  const trimmed = rawInner.trim();
  const pipeIdx = trimmed.indexOf('|');
  const rawTarget = (pipeIdx >= 0 ? trimmed.slice(0, pipeIdx) : trimmed).trim();
  const alias = pipeIdx >= 0 ? trimmed.slice(pipeIdx + 1).trim() || null : null;

  let targetStem = rawTarget;
  let targetHeading: string | null = null;
  let targetBlockRef: string | null = null;

  const hashIdx = rawTarget.indexOf('#');
  if (hashIdx >= 0) {
    targetStem = rawTarget.slice(0, hashIdx).trim();
    const sub = rawTarget.slice(hashIdx + 1).trim();
    if (sub.startsWith('^')) {
      targetBlockRef = sub.slice(1).trim() || null;
    } else if (sub) {
      targetHeading = sub;
    }
  }

  targetStem = targetStem.replace(/\\/g, '/').replace(/\.md$/i, '');

  const fallbackLabel = targetStem.split('/').pop() || rawTarget;
  const displayText = alias ?? (targetHeading ? `${fallbackLabel} › ${targetHeading}` : fallbackLabel);

  return {
    rawInner: trimmed,
    targetStem,
    targetHeading,
    targetBlockRef,
    alias,
    isEmbed,
    displayText,
  };
}

export function formatWikiLinkMarkdown(rawTarget: string, alias?: string | null, isEmbed = false): string {
  const inner = alias && alias.trim() ? `${rawTarget}|${alias.trim()}` : rawTarget;
  return isEmbed ? `![[${inner}]]` : `[[${inner}]]`;
}

export const WIKI_OR_HIGHLIGHT_RE = /(!?\[\[[^[\]\n]+?\]\]|==(?=\S)(?:.*?)(?<=\S)==)/g;

export interface InlineToken {
  type: 'text' | 'wikiLink' | 'noteEmbed' | 'databaseEmbed' | 'highlight';
  raw: string;
  value: string;
  alias?: string | null;
  target?: string;
}

export function tokenizeInlineSyntax(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  WIKI_OR_HIGHLIGHT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = WIKI_OR_HIGHLIGHT_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: 'text',
        raw: text.slice(lastIndex, match.index),
        value: text.slice(lastIndex, match.index),
      });
    }
    const raw = match[0];
    if (raw.startsWith('![[') && raw.endsWith(']]')) {
      const inner = raw.slice(3, -2);
      const parsed = parseWikiLinkInner(inner, true);
      if (parsed.targetStem.toLowerCase().endsWith('.folio.yaml') || inner.toLowerCase().includes('.folio.yaml')) {
        tokens.push({
          type: 'databaseEmbed',
          raw,
          value: inner.trim(),
          target: inner.split('|')[0].trim(),
          alias: parsed.alias,
        });
      } else {
        tokens.push({
          type: 'noteEmbed',
          raw,
          value: inner.trim(),
          target: inner.split('|')[0].trim(),
          alias: parsed.alias,
        });
      }
    } else if (raw.startsWith('[[') && raw.endsWith(']]')) {
      const inner = raw.slice(2, -2);
      const parsed = parseWikiLinkInner(inner, false);
      tokens.push({
        type: 'wikiLink',
        raw,
        value: inner.trim(),
        target: inner.split('|')[0].trim(),
        alias: parsed.alias,
      });
    } else if (raw.startsWith('==') && raw.endsWith('==')) {
      tokens.push({
        type: 'highlight',
        raw,
        value: raw.slice(2, -2),
      });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({
      type: 'text',
      raw: text.slice(lastIndex),
      value: text.slice(lastIndex),
    });
  }

  return tokens;
}

export const IMAGE_EMBED_EXT_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

export function isImageEmbedTarget(rawTarget: string): boolean {
  const pathPart = rawTarget.split('|')[0].split('#')[0].trim();
  return IMAGE_EMBED_EXT_RE.test(pathPart);
}

export function extractWikiLinksFromText(text: string): ParsedWikiLink[] {
  const out: ParsedWikiLink[] = [];
  const re = /(!?)\[\[([^[\]\n]+?)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(parseWikiLinkInner(m[2], m[1] === '!'));
  }
  return out;
}
