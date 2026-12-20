import { describe, expect, it } from 'vitest';
import { estimateTokens, truncateToTokens } from '@shared/text/tokens';

describe('token estimation and truncation', () => {
  it('returns 0 for empty string and distinguishes CJK vs ASCII density', () => {
    expect(estimateTokens('')).toBe(0);

    const ascii = 'a'.repeat(400);
    const cjk = '知'.repeat(400);
    const asciiTok = estimateTokens(ascii);
    const cjkTok = estimateTokens(cjk);

    // ASCII ~ chars/4 * 1.15 = 115; CJK ~ chars*1.0 * 1.15 = 460
    expect(asciiTok).toBeGreaterThanOrEqual(100);
    expect(asciiTok).toBeLessThanOrEqual(130);
    expect(cjkTok).toBeGreaterThanOrEqual(420);
    expect(cjkTok).toBeLessThanOrEqual(500);
    expect(cjkTok).toBeGreaterThan(asciiTok * 3);
  });

  it('truncates oversized strings with ellipsis while leaving short strings intact', () => {
    const short = 'Short note text.';
    expect(truncateToTokens(short, 100)).toBe(short);

    const long = 'Sentence about local-first sync. '.repeat(200);
    const truncated = truncateToTokens(long, 120);
    expect(truncated.endsWith('\n…')).toBe(true);
    expect(estimateTokens(truncated)).toBeLessThanOrEqual(140);
  });
});
