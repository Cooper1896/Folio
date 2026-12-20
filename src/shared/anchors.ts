import DiffMatchPatch from 'diff-match-patch';
import type { TextQuoteAnchor } from './types/ai';
import { hasCJK } from './text/cjk';
import { segmentSentences } from './text/sentences';

export interface IndexedBlockText {
  blockId: string;
  ordinal: number;
  flatText: string;
}

export interface ResolvedAnchorMatch {
  blockId: string;
  blockOrdinal: number;
  charFrom: number;
  charTo: number;
  tier: 'exact-block' | 'exact-cross-block' | 'fuzzy';
  score: number;
}

/** Plan §5.4.2 — Tier 3 uses diff-match-patch with Match_Threshold 0.35. */
const dmp = new DiffMatchPatch();
dmp.Match_Threshold = 0.35;

/** Minimum normalized similarity for a fuzzy anchor to be accepted (plan §5.4.2). */
export const FUZZY_MATCH_THRESHOLD = 0.82;

const WORD_CHAR_RE = /[\p{L}\p{N}_'\u2019]/u;
const WHITESPACE_RE = /\s/;

function commonSuffixLen(a: string, b: string): number {
  let i = a.length - 1;
  let j = b.length - 1;
  let count = 0;
  while (i >= 0 && j >= 0 && a[i] === b[j]) {
    count++;
    i--;
    j--;
  }
  return count;
}

function commonPrefixLen(a: string, b: string): number {
  const lim = Math.min(a.length, b.length);
  let i = 0;
  while (i < lim && a[i] === b[i]) i++;
  return i;
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const positions: number[] = [];
  let idx = 0;
  while (idx <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    positions.push(found);
    idx = found + 1;
  }
  return positions;
}

function bestExactInBlock(
  block: IndexedBlockText,
  anchor: TextQuoteAnchor,
): { charFrom: number; charTo: number; contextScore: number } | null {
  const hits = findAllOccurrences(block.flatText, anchor.quoteText);
  if (hits.length === 0) return null;
  let best = { charFrom: hits[0], charTo: hits[0] + anchor.quoteText.length, contextScore: -1 };
  for (const pos of hits) {
    const before = block.flatText.slice(Math.max(0, pos - 40), pos);
    const after = block.flatText.slice(pos + anchor.quoteText.length, pos + anchor.quoteText.length + 40);
    const contextScore =
      commonSuffixLen(before, anchor.prefix) + commonPrefixLen(after, anchor.suffix);
    if (contextScore > best.contextScore) {
      best = { charFrom: pos, charTo: pos + anchor.quoteText.length, contextScore };
    }
  }
  return best;
}

function levenshteinSimilarity(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0 && lb === 0) return 1;
  if (la === 0 || lb === 0) return 0;
  const maxLen = Math.max(la, lb);
  if (Math.abs(la - lb) / maxLen > 0.35) return 0;
  const prev = new Int32Array(lb + 1);
  const curr = new Int32Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev.set(curr);
  }
  return 1 - prev[lb] / maxLen;
}

/**
 * Locate approximate occurrences of `pattern` inside `text`.
 *
 * Plan §5.4.2 asks for `diff_match_patch.match_main(block.flatText, quoteText, 0)`.
 * The bundled diff-match-patch bitap search encodes the pattern into a 32-bit mask
 * (`Match_MaxBits`), so patterns longer than 32 characters throw "Pattern too long".
 * The quote head is therefore used as the bitap probe and the location is swept
 * across the block; the full quote is still scored with normalized Levenshtein.
 */
function findApproximateMatch(text: string, pattern: string): number[] {
  const probe = pattern.slice(0, dmp.Match_MaxBits);
  if (!probe) return [];

  const step = Math.max(1, Math.floor(dmp.Match_Distance / 2));
  const locations: number[] = [0];
  for (let loc = step; loc < text.length; loc += step) locations.push(loc);
  locations.push(text.length);

  const starts: number[] = [];
  for (const loc of locations) {
    let raw: unknown;
    try {
      raw = dmp.match_main(text, probe, loc);
    } catch {
      return starts;
    }
    if (Array.isArray(raw)) {
      const [start, end] = raw as number[];
      if (start >= 0 && end > start) starts.push(start);
      continue;
    }
    const start = raw as number;
    if (typeof start === 'number' && start >= 0) starts.push(start);
  }
  return starts;
}

/** Expand a matched range outward until it sits on word boundaries (Latin scripts). */
function snapToWordBoundary(
  text: string,
  from: number,
  to: number,
): { charFrom: number; charTo: number } {
  let start = from;
  let end = to;
  while (start < end && WHITESPACE_RE.test(text[start])) start++;
  while (end > start && WHITESPACE_RE.test(text[end - 1])) end--;
  if (start >= end) return { charFrom: from, charTo: to };
  while (start > 0 && WORD_CHAR_RE.test(text[start - 1])) start--;
  while (end < text.length && WORD_CHAR_RE.test(text[end])) end++;
  return { charFrom: start, charTo: end };
}

/** Expand a matched range outward to the enclosing sentence (CJK scripts, plan §5.4.2). */
function snapToSentenceBoundary(
  text: string,
  from: number,
  to: number,
): { charFrom: number; charTo: number } {
  const spans = segmentSentences(text);
  if (spans.length === 0) return { charFrom: from, charTo: to };
  const mid = (from + to) / 2;
  for (const span of spans) {
    if (mid >= span.start && mid <= span.end) {
      return { charFrom: span.start, charTo: span.end };
    }
  }
  return { charFrom: from, charTo: to };
}

function fuzzySearchBlock(
  block: IndexedBlockText,
  quote: string,
): { charFrom: number; charTo: number; score: number } | null {
  const hay = block.flatText;
  const qLen = quote.length;
  if (!hay || !qLen || qLen > 600) return null;

  const candidates = findApproximateMatch(hay, quote);
  if (candidates.length === 0) return null;

  let best: { start: number; end: number; score: number } | null = null;
  for (const anchorStart of candidates) {
    // The edited region can shift the true window by a few characters, so probe a
    // small neighbourhood and keep the best normalized-Levenshtein window.
    for (let offset = -8; offset <= 8; offset++) {
      const start = anchorStart + offset;
      if (start < 0 || start + qLen > hay.length) continue;
      const candidate = hay.slice(start, start + qLen);
      const score = levenshteinSimilarity(candidate.toLowerCase(), quote.toLowerCase());
      if (score < FUZZY_MATCH_THRESHOLD) continue;
      if (!best || score > best.score) {
        best = { start, end: start + qLen, score };
      }
    }
  }
  if (!best) return null;

  const matched = hay.slice(best.start, best.end);
  const snapped =
    hasCJK(matched) || hasCJK(quote)
      ? snapToSentenceBoundary(hay, best.start, best.end)
      : snapToWordBoundary(hay, best.start, best.end);

  return { charFrom: snapped.charFrom, charTo: snapped.charTo, score: best.score };
}

export function resolveAnchor(
  blocks: IndexedBlockText[],
  anchor: TextQuoteAnchor,
): ResolvedAnchorMatch | null {
  const quote = anchor.quoteText.trim();
  if (!quote) return null;
  const normalizedAnchor: TextQuoteAnchor = { ...anchor, quoteText: quote };

  // Tier 1: Exact blockId + exact quote
  const targetBlock = blocks.find((b) => b.blockId === anchor.blockId);
  if (targetBlock) {
    const hit = bestExactInBlock(targetBlock, normalizedAnchor);
    if (hit) {
      return {
        blockId: targetBlock.blockId,
        blockOrdinal: targetBlock.ordinal,
        charFrom: hit.charFrom,
        charTo: hit.charTo,
        tier: 'exact-block',
        score: 1,
      };
    }
  }

  // Tier 2: Cross-block exact quote
  let bestCross: ResolvedAnchorMatch | null = null;
  let bestCtx = -1;
  for (const block of blocks) {
    if (targetBlock && block.blockId === targetBlock.blockId) continue;
    const hit = bestExactInBlock(block, normalizedAnchor);
    if (hit && hit.contextScore > bestCtx) {
      bestCtx = hit.contextScore;
      bestCross = {
        blockId: block.blockId,
        blockOrdinal: block.ordinal,
        charFrom: hit.charFrom,
        charTo: hit.charTo,
        tier: 'exact-cross-block',
        score: 0.98,
      };
    }
  }
  if (bestCross) return bestCross;

  // Tier 3: Fuzzy match (diff-match-patch) with normalized similarity >= 0.82
  let bestFuzzy: ResolvedAnchorMatch | null = null;
  for (const block of blocks) {
    const hit = fuzzySearchBlock(block, quote);
    if (hit && (!bestFuzzy || hit.score > bestFuzzy.score)) {
      bestFuzzy = {
        blockId: block.blockId,
        blockOrdinal: block.ordinal,
        charFrom: hit.charFrom,
        charTo: hit.charTo,
        tier: 'fuzzy',
        score: hit.score,
      };
    }
  }
  return bestFuzzy;
}
