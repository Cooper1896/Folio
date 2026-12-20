import { CHUNK_HARD_MAX_TOKENS, CHUNK_TARGET_TOKENS } from '@shared/constants';
import type { DeterministicBlock } from '@shared/markdown/blocks';
import { estimateTokens } from '@shared/text/tokens';
import { segmentSentences } from '@shared/text/sentences';
import { sha256Hex } from '../util/hash';

export interface GeneratedChunk {
  chunkId: string;
  notePathKey: string;
  ordinal: number;
  headingPath: string;
  blockIds: string[];
  text: string;
  textHash: string;
  tokenEstimate: number;
}

export function chunkNoteBlocks(notePathKey: string, blocks: DeterministicBlock[]): GeneratedChunk[] {
  const chunks: GeneratedChunk[] = [];
  let currentHeading = '';
  let currentBlocks: DeterministicBlock[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (currentBlocks.length === 0) return;
    const text = currentBlocks.map((b) => b.plainText).filter(Boolean).join('\n\n').trim();
    if (!text) {
      currentBlocks = [];
      currentTokens = 0;
      return;
    }
    const ordinal = chunks.length;
    const textHash = sha256Hex(`${currentHeading}\n${text}`);
    chunks.push({
      chunkId: `${notePathKey}#c${ordinal}`,
      notePathKey,
      ordinal,
      headingPath: currentHeading,
      blockIds: currentBlocks.map((b) => b.blockId),
      text,
      textHash,
      tokenEstimate: estimateTokens(text),
    });
    currentBlocks = [];
    currentTokens = 0;
  };

  for (const block of blocks) {
    if (!block.plainText.trim()) continue;
    const bTokens = estimateTokens(block.plainText);

    if (block.headingPath !== currentHeading && currentBlocks.length > 0) {
      flush();
    }
    currentHeading = block.headingPath;

    if (bTokens > CHUNK_HARD_MAX_TOKENS) {
      flush();
      const sents = segmentSentences(block.plainText);
      let acc: string[] = [];
      let accTokens = 0;
      for (const s of sents) {
        const sTok = estimateTokens(s.text);
        if (acc.length > 0 && accTokens + sTok > CHUNK_TARGET_TOKENS) {
          const text = acc.join(' ').trim();
          const ordinal = chunks.length;
          chunks.push({
            chunkId: `${notePathKey}#c${ordinal}`,
            notePathKey,
            ordinal,
            headingPath: currentHeading,
            blockIds: [block.blockId],
            text,
            textHash: sha256Hex(`${currentHeading}\n${text}`),
            tokenEstimate: estimateTokens(text),
          });
          // Keep 1-sentence overlap
          const last = acc[acc.length - 1];
          acc = last ? [last, s.text] : [s.text];
          accTokens = (last ? estimateTokens(last) : 0) + sTok;
        } else {
          acc.push(s.text);
          accTokens += sTok;
        }
      }
      if (acc.length > 0) {
        const text = acc.join(' ').trim();
        const ordinal = chunks.length;
        chunks.push({
          chunkId: `${notePathKey}#c${ordinal}`,
          notePathKey,
          ordinal,
          headingPath: currentHeading,
          blockIds: [block.blockId],
          text,
          textHash: sha256Hex(`${currentHeading}\n${text}`),
          tokenEstimate: estimateTokens(text),
        });
      }
      continue;
    }

    if (currentBlocks.length > 0 && currentTokens + bTokens > CHUNK_TARGET_TOKENS) {
      flush();
    }
    currentBlocks.push(block);
    currentTokens += bTokens;
  }

  flush();
  return chunks;
}
