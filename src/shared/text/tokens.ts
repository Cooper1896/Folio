import { countCJK } from './cjk';

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = countCJK(text);
  const nonCjk = Math.max(0, text.length - cjk);
  return Math.ceil((nonCjk / 4 + cjk * 1.0) * 1.15);
}

export function truncateToTokens(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const ratio = maxTokens / Math.max(1, estimateTokens(text));
  const approxLen = Math.max(32, Math.floor(text.length * ratio * 0.92));
  return text.slice(0, approxLen) + '\n…';
}
