import type { TextQuoteAnchor } from './types/ai';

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

function fuzzySearchBlock(
  block: IndexedBlockText,
  quote: string,
): { charFrom: number; charTo: number; score: number } | null {
  const hay = block.flatText;
  const qLen = quote.length;
  if (!hay || !qLen || qLen > 600) return null;

  const anchorPrefix = quote.slice(0, Math.min(12, qLen)).toLowerCase();
  const hayLower = hay.toLowerCase();
  const candidateStarts = new Set<number>();

  let searchFrom = 0;
  while (searchFrom < hayLower.length) {
    const idx = hayLower.indexOf(anchorPrefix.slice(0, Math.min(6, anchorPrefix.length)), searchFrom);
    if (idx === -1) break;
    candidateStarts.add(Math.max(0, idx - 2));
    searchFrom = idx + 1;
    if (candidateStarts.size >= 24) break;
  }

  if (candidateStarts.size === 0 && hay.length <= qLen * 2.5) {
    for (let i = 0; i <= Math.max(0, hay.length - Math.floor(qLen * 0.8)); i += Math.max(1, Math.floor(qLen * 0.1))) {
      candidateStarts.add(i);
    }
  }

  let best: { charFrom: number; charTo: number; score: number } | null = null;
  for (const start of candidateStarts) {
    const end = Math.min(hay.length, start + qLen);
    const slice = hay.slice(start, end);
    const score = levenshteinSimilarity(slice.toLowerCase(), quote.toLowerCase());
    if (score >= 0.82 && (!best || score > best.score)) {
      best = { charFrom: start, charTo: end, score };
    }
  }
  return best;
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

  // Tier 3: Fuzzy match >= 0.82 similarity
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
