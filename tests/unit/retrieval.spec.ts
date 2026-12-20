import { describe, expect, it } from 'vitest';
import { reciprocalRankFusion } from '@main/ai/context/retrieval';
import { cosineSimilarity, normalizeL2 } from '@main/index/vectorStore';

describe('hybrid retrieval RRF & vector math', () => {
  it('fuses lexical and vector rankings with RRF(k=60) boosting dual-leg hits', () => {
    const lexical = ['c1', 'c2', 'c3'];
    const vector = ['c2', 'c4', 'c1'];
    const scores = reciprocalRankFusion(lexical, vector, 60);

    // c2 is rank 1 in lexical (1/62) + rank 0 in vector (1/61)
    // c1 is rank 0 in lexical (1/61) + rank 2 in vector (1/63)
    expect(scores.get('c2')!).toBeCloseTo(1 / 62 + 1 / 61, 8);
    expect(scores.get('c1')!).toBeCloseTo(1 / 61 + 1 / 63, 8);
    expect(scores.get('c2')!).toBeGreaterThan(scores.get('c1')!);
    expect(scores.get('c1')!).toBeGreaterThan(scores.get('c4')!);
    expect(scores.get('c4')!).toBeCloseTo(1 / 62, 8);
    expect(scores.get('c3')!).toBeCloseTo(1 / 63, 8);
  });

  it('normalizes vectors to unit L2 norm for cosine dot-product similarity', () => {
    const a = normalizeL2([3, 4, 0]);
    const b = normalizeL2([3, 4, 0]);
    const ortho = normalizeL2([4, -3, 0]);

    expect(cosineSimilarity(a, b)).toBeCloseTo(1.0, 5);
    expect(cosineSimilarity(a, ortho)).toBeCloseTo(0.0, 5);
  });
});
