// Matches #tag or #知识/图谱 preceded by start-of-string or whitespace/punctuation, NOT inside URLs or hex colors
export const INLINE_TAG_RE = /(?:^|(?<=[\s([{,;，。；、]))#([\p{L}\p{N}_\-/]*[\p{L}\p{N}\u3400-\u9fff][\p{L}\p{N}_\-/]*)/gu;

export interface InlineTagMatch {
  tag: string;
  start: number;
  end: number;
}

export function findInlineTags(text: string): InlineTagMatch[] {
  const matches: InlineTagMatch[] = [];
  INLINE_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_TAG_RE.exec(text)) !== null) {
    const tag = m[1];
    // Skip pure hex colors like #4F46E5 or #FFFFFF or Markdown heading markers
    if (/^[0-9a-fA-F]{3,8}$/.test(tag) && /^\d|[0-9a-fA-F]{6}$/.test(tag)) {
      if (m[0].length === 7 && /^[0-9a-fA-F]{6}$/.test(tag)) continue;
    }
    if (/^\d+$/.test(tag)) continue;
    matches.push({
      tag: tag.toLowerCase(),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return matches;
}

export function extractTagsFromText(text: string): string[] {
  const set = new Set<string>();
  for (const m of findInlineTags(text)) {
    set.add(m.tag);
  }
  return Array.from(set);
}
