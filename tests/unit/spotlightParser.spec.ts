import { describe, expect, it } from 'vitest';
import { SpotlightStreamParser } from '@main/ai/spotlightParser';

describe('SpotlightStreamParser', () => {
  it('strips <folio-spotlight> JSON across single-character streamed chunks without leaking raw tags', () => {
    const payload =
      '<folio-spotlight>\n{"blockId":"b_1_0","quoteText":"Wait for vector clock.","prefix":"","suffix":"","rationale":"Epoch rule","suggestedReplacement":"Wait for active peers or 30 days."}\n</folio-spotlight>\nYes, though CRDT Merge Notes specifies a 30-day epoch.';

    const parser = new SpotlightStreamParser();
    let visible = '';
    let spotlightCount = 0;
    let emittedQuote = '';

    for (const ch of payload) {
      const res = parser.push(ch);
      visible += res.visibleDelta;
      if (res.spotlight) {
        spotlightCount++;
        emittedQuote = res.spotlight.quoteText;
      }
    }
    visible += parser.flush().visibleDelta;

    expect(spotlightCount).toBe(1);
    expect(emittedQuote).toBe('Wait for vector clock.');
    expect(visible).toBe('Yes, though CRDT Merge Notes specifies a 30-day epoch.');
    expect(visible).not.toContain('<folio-spotlight>');
  });

  it('passes through regular prose immediately without holding back', () => {
    const parser = new SpotlightStreamParser();
    const res = parser.push('Here is the summary.');
    expect(res.visibleDelta).toBe('Here is the summary.');
    expect(res.spotlight).toBeNull();
  });

  it('discards malformed spotlight JSON gracefully and still streams prose', () => {
    const parser = new SpotlightStreamParser();
    const res = parser.push('<folio-spotlight>{broken json}</folio-spotlight>\nClean prose answer.');
    expect(res.spotlight).toBeNull();
    expect(res.visibleDelta).toBe('Clean prose answer.');
  });
});
