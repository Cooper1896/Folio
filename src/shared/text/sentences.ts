export interface SentenceSpan {
  text: string;
  start: number;
  end: number;
}

const FALLBACK_BOUNDARY_RE = /[^.!?。！？；\n]+(?:[.!?。！？；]+["'”’)\]]*|$)/g;

export function segmentSentences(text: string): SentenceSpan[] {
  if (!text.trim()) return [];

  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter('und', { granularity: 'sentence' });
    const out: SentenceSpan[] = [];
    for (const part of seg.segment(text)) {
      const raw = part.segment;
      const trimmedStart = raw.length - raw.trimStart().length;
      const trimmedEnd = raw.trimEnd().length;
      if (trimmedEnd > trimmedStart) {
        out.push({
          text: raw.slice(trimmedStart, trimmedEnd),
          start: part.index + trimmedStart,
          end: part.index + trimmedEnd,
        });
      }
    }
    if (out.length > 0) return out;
  }

  const out: SentenceSpan[] = [];
  let m: RegExpExecArray | null;
  FALLBACK_BOUNDARY_RE.lastIndex = 0;
  while ((m = FALLBACK_BOUNDARY_RE.exec(text)) !== null) {
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const end = raw.trimEnd().length;
    if (end > lead) {
      out.push({
        text: raw.slice(lead, end),
        start: m.index + lead,
        end: m.index + end,
      });
    }
  }
  return out.length > 0 ? out : [{ text: text.trim(), start: 0, end: text.length }];
}

export function extractSentenceAtOffset(
  blockText: string,
  offset: number,
  blockId: string,
): { blockId: string; quoteText: string; prefix: string; suffix: string } | null {
  const spans = segmentSentences(blockText);
  if (spans.length === 0) return null;
  const clamped = Math.max(0, Math.min(offset, blockText.length));
  const hit =
    spans.find((s) => clamped >= s.start && clamped <= s.end) ??
    spans.reduce((best, cur) =>
      Math.abs(cur.start - clamped) < Math.abs(best.start - clamped) ? cur : best,
    );
  const prefix = blockText.slice(Math.max(0, hit.start - 32), hit.start);
  const suffix = blockText.slice(hit.end, Math.min(blockText.length, hit.end + 32));
  return { blockId, quoteText: hit.text, prefix, suffix };
}
