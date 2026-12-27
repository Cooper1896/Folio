import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import DiffMatchPatch from 'diff-match-patch';
import { hasCJK } from '@shared/text/cjk';
import { computeBlockId, fnv1a32Base36, normalizeBlockText } from '@shared/markdown/blocks';
import { findInlineTags } from '@shared/markdown/tags';
import { parseWikiLinkInner } from '@shared/markdown/wikiLink';
import { parseMarkdownAst } from '@shared/markdown/parse';
import { mdastToPm } from '@shared/markdown/mdastToPm';
import { pmToMdast } from '@shared/markdown/pmToMdast';
import { stringifyMarkdownAst } from '@shared/markdown/serialize';
import { resolveAnchor, type IndexedBlockText } from '@shared/anchors';
import type { SpotlightPayload } from '@shared/types/ai';

// --- 1. BlockIndex Plugin: deterministic blockId <-> PM position map ---
export interface BlockMapEntry extends IndexedBlockText {
  blockFrom: number;
  blockTo: number;
  nodeType: string;
  /** `${nodeType}:${hash}` occurrence key; empty for explicit-anchor blocks. */
  hashKey: string;
  segments: Array<{ charStart: number; charEnd: number; pmStart: number; pmEnd: number; isText: boolean }>;
}

export const blockIndexKey = new PluginKey<BlockMapEntry[]>('folioBlockIndex');
export const BLOCK_INDEX_REBUILD_META = 'folioBlockIndexRebuild';

/** Occurrence key used by computeBlockId for a (nodeType, text) pair. */
function blockHashKey(nodeType: string, plainText: string): { key: string; idPrefix: string } {
  const canonical = `${nodeType}\u0000${normalizeBlockText(plainText)}`;
  const h = fnv1a32Base36(canonical);
  return { key: `${nodeType}:${h}`, idPrefix: `b_${h}_` };
}

function collectBlockEntry(
  node: PmNode,
  offset: number,
  seen: Map<string, number>,
  ordinal: number,
): BlockMapEntry | null {
  if (node.type.name === 'horizontalRule') return null;

  const segments: BlockMapEntry['segments'] = [];
  let flatText = '';

  if (node.type.name === 'image') {
    const imgText =
      (node.attrs?.alt ? String(node.attrs.alt) : '') || (node.attrs?.src ? String(node.attrs.src) : '');
    const { blockId } = computeBlockId('image', normalizeBlockText(imgText), seen);
    const identity = blockHashKey('image', imgText);
    return {
      blockId,
      ordinal,
      flatText: imgText,
      blockFrom: offset,
      blockTo: offset + node.nodeSize,
      nodeType: 'image',
      hashKey: blockId.startsWith(identity.idPrefix) ? identity.key : '',
      segments: imgText
        ? [{ charStart: 0, charEnd: imgText.length, pmStart: offset, pmEnd: offset + node.nodeSize, isText: false }]
        : [],
    };
  }

  node.descendants((child, relPos) => {
    const absPos = offset + 1 + relPos;
    if (child.isText && child.text) {
      const start = flatText.length;
      flatText += child.text;
      segments.push({
        charStart: start,
        charEnd: flatText.length,
        pmStart: absPos,
        pmEnd: absPos + child.text.length,
        isText: true,
      });
    } else if (child.type.name === 'wikiLink') {
      const rawTarget = String(child.attrs.rawTarget ?? '');
      const alias = child.attrs.alias ? String(child.attrs.alias) : null;
      const label = parseWikiLinkInner(alias ? `${rawTarget}|${alias}` : rawTarget, false).displayText;
      const start = flatText.length;
      flatText += label;
      segments.push({
        charStart: start,
        charEnd: flatText.length,
        pmStart: absPos,
        pmEnd: absPos + child.nodeSize,
        isText: false,
      });
      return false;
    } else if (child.type.name === 'htmlInline') {
      const raw = String(child.attrs?.raw ?? '');
      if (raw) {
        const start = flatText.length;
        flatText += raw;
        segments.push({
          charStart: start,
          charEnd: flatText.length,
          pmStart: absPos,
          pmEnd: absPos + child.nodeSize,
          isText: false,
        });
      }
      return false;
    } else if (child.type.name === 'image') {
      const imgText =
        (child.attrs?.alt ? String(child.attrs.alt) : '') || (child.attrs?.src ? String(child.attrs?.src) : '');
      if (imgText) {
        const start = flatText.length;
        flatText += imgText;
        segments.push({
          charStart: start,
          charEnd: flatText.length,
          pmStart: absPos,
          pmEnd: absPos + child.nodeSize,
          isText: false,
        });
      }
      return false;
    } else if (
      child.type.name === 'noteEmbed' ||
      child.type.name === 'databaseEmbed' ||
      child.type.name === 'htmlBlock'
    ) {
      return false;
    } else if (child.type.name === 'hardBreak') {
      const start = flatText.length;
      flatText += ' ';
      segments.push({
        charStart: start,
        charEnd: flatText.length,
        pmStart: absPos,
        pmEnd: absPos + 1,
        isText: false,
      });
    }
    return true;
  });

  const { blockId } = computeBlockId(node.type.name, normalizeBlockText(flatText), seen);
  const identity = blockHashKey(node.type.name, flatText);
  return {
    blockId,
    ordinal,
    flatText,
    blockFrom: offset,
    blockTo: offset + node.nodeSize,
    nodeType: node.type.name,
    hashKey: blockId.startsWith(identity.idPrefix) ? identity.key : '',
    segments,
  };
}

function buildBlockMap(doc: PmNode, leadingH1: string | null = null): BlockMapEntry[] {
  const entries: BlockMapEntry[] = [];
  const seen = new Map<string, number>();
  let ordinal = 0;

  if (leadingH1 !== null) {
    computeBlockId('heading', normalizeBlockText(leadingH1), seen);
    ordinal = 1;
  }

  doc.forEach((node, offset) => {
    const entry = collectBlockEntry(node, offset, seen, ordinal);
    if (!entry) return;
    entries.push(entry);
    ordinal++;
  });

  return entries;
}

/** Reconstruct the occurrence counters that apply to entries[0..count). */
function seenCountsFor(
  entries: BlockMapEntry[],
  leadingH1: string | null,
  count: number,
): Map<string, number> {
  const seen = new Map<string, number>();
  if (leadingH1 !== null) {
    computeBlockId('heading', normalizeBlockText(leadingH1), seen);
  }
  for (let i = 0; i < count && i < entries.length; i++) {
    const key = entries[i].hashKey;
    if (!key) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return seen;
}

function findChildAtOffset(
  doc: PmNode,
  offset: number,
): { index: number; node: PmNode; offset: number } | null {
  let index = 0;
  let found: { index: number; node: PmNode; offset: number } | null = null;
  doc.forEach((node, nodeOffset) => {
    if (found) return;
    if (node.type.name === 'horizontalRule') return;
    if (nodeOffset === offset) {
      found = { index, node, offset: nodeOffset };
      return;
    }
    index++;
  });
  return found;
}

function changedDocRange(
  tr: Transaction,
): { oldFrom: number; oldTo: number; newFrom: number; newTo: number } | null {
  if (tr.mapping.maps.length !== 1) return null;
  let oldFrom = Number.POSITIVE_INFINITY;
  let oldTo = Number.NEGATIVE_INFINITY;
  let newFrom = Number.POSITIVE_INFINITY;
  let newTo = Number.NEGATIVE_INFINITY;
  tr.mapping.maps[0].forEach((stepOldFrom, stepOldTo, stepNewFrom, stepNewTo) => {
    oldFrom = Math.min(oldFrom, stepOldFrom);
    oldTo = Math.max(oldTo, stepOldTo);
    newFrom = Math.min(newFrom, stepNewFrom);
    newTo = Math.max(newTo, stepNewTo);
  });
  if (!Number.isFinite(oldFrom)) return null;
  return { oldFrom, oldTo, newFrom, newTo };
}

/**
 * Incremental block index update (plan WS-D.4').
 * Only the block that contains the edit is rebuilt; every other entry is reused.
 */
function updateBlockMap(
  prev: BlockMapEntry[],
  tr: Transaction,
  oldState: EditorState,
  newState: EditorState,
  leadingH1: string | null,
): BlockMapEntry[] {
  const fallback = () => buildBlockMap(newState.doc, leadingH1);
  const range = changedDocRange(tr);
  if (!range) return fallback();
  if (oldState.doc.childCount !== newState.doc.childCount) return fallback();

  const index = prev.findIndex(
    (entry) => range.oldFrom > entry.blockFrom && range.oldTo < entry.blockTo,
  );
  if (index === -1) return fallback();

  const newBlockFrom = tr.mapping.map(prev[index].blockFrom, 1);
  const target = findChildAtOffset(newState.doc, newBlockFrom);
  if (!target || target.index !== index) return fallback();
  if (!(range.newFrom > target.offset && range.newTo < target.offset + target.node.nodeSize)) {
    return fallback();
  }

  const seenBefore = seenCountsFor(prev, leadingH1, index);
  const seenAfter = new Map(seenBefore);
  const rebuilt = collectBlockEntry(target.node, target.offset, seenAfter, prev[index].ordinal);
  if (!rebuilt) return fallback();

  // Occurrence counters of keys that also appear further down would shift the
  // trailing block ids, so the whole map has to be rebuilt in that case.
  for (let i = index + 1; i < prev.length; i++) {
    const key = prev[i].hashKey;
    if (!key) continue;
    if ((seenBefore.get(key) ?? 0) !== (seenAfter.get(key) ?? 0)) return fallback();
  }

  const next = prev.slice();
  next[index] = rebuilt;
  return next;
}

export function charOffsetToPmPos(entry: BlockMapEntry, charOffset: number, side: 'start' | 'end'): number {
  for (const seg of entry.segments) {
    if (charOffset >= seg.charStart && charOffset <= seg.charEnd) {
      if (seg.isText) return seg.pmStart + (charOffset - seg.charStart);
      return side === 'start' ? seg.pmStart : seg.pmEnd;
    }
  }
  const last = entry.segments[entry.segments.length - 1];
  return last ? last.pmEnd : entry.blockFrom + 1;
}

export const BlockIndexExtension = Extension.create<unknown, { leadingH1: string | null }>({
  name: 'folioBlockIndex',
  addStorage() {
    return {
      leadingH1: null,
    };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin<BlockMapEntry[]>({
        key: blockIndexKey,
        state: {
          init: (_cfg, state) => buildBlockMap(state.doc, storage.leadingH1),
          apply: (tr, prev, oldState, newState) => {
            const rebuildMeta = tr.getMeta(BLOCK_INDEX_REBUILD_META) as string | null | undefined;
            if (rebuildMeta !== undefined) {
              storage.leadingH1 = rebuildMeta;
              return buildBlockMap(newState.doc, storage.leadingH1);
            }
            if (!tr.docChanged) return prev;
            return updateBlockMap(prev, tr, oldState, newState, storage.leadingH1);
          },
        },
      }),
    ];
  },
});

// --- 2. Non-Destructive AI Sentence Spotlight Decoration Plugin ---
export interface SpotlightMeta {
  anchorId: string;
  spotlight: SpotlightPayload;
  paragraphLabel?: string;
}

export interface SpotlightPluginState {
  anchorId: string | null;
  pmFrom: number;
  pmTo: number;
  blockFrom: number;
  blockTo: number;
  status: 'resolved' | 'fuzzy' | 'stale' | 'idle';
  decorations: DecorationSet;
  freshToken: number;
}

export const spotlightKey = new PluginKey<SpotlightPluginState>('folioSpotlight');
export const SPOTLIGHT_META = 'folioSpotlightMeta';

/** 1-based ordinal of the top-level content block that starts at `blockFrom`. */
function paragraphOrdinalOf(doc: PmNode, blockFrom: number): number {
  let ordinal = 0;
  let result = 1;
  doc.forEach((node, offset) => {
    if (node.type.name === 'horizontalRule') return;
    ordinal++;
    if (offset === blockFrom) result = ordinal;
  });
  return result;
}

function buildSpotlightDecorations(
  doc: PmNode,
  activeBlockFrom: number,
  activeBlockTo: number,
  pmFrom: number,
  pmTo: number,
  anchorId: string,
  fresh: boolean,
  focusLabel: string,
): DecorationSet {
  const decos: Decoration[] = [];
  decos.push(
    Decoration.inline(pmFrom, pmTo, {
      class: fresh ? 'pm-spotlight-sentence pm-spotlight-pulse' : 'pm-spotlight-sentence',
      'data-spotlight-id': anchorId,
    }),
  );
  decos.push(
    Decoration.node(activeBlockFrom, activeBlockTo, {
      class: 'pm-spotlight-active-block',
      'data-focus-label': focusLabel,
      'data-block-para': `Para ${paragraphOrdinalOf(doc, activeBlockFrom)}`,
    }),
  );

  doc.forEach((node, offset) => {
    if (offset !== activeBlockFrom) {
      decos.push(
        Decoration.node(offset, offset + node.nodeSize, {
          class: 'pm-spotlight-dimmed',
        }),
      );
    }
  });

  return DecorationSet.create(doc, decos);
}

export const SpotlightExtension = Extension.create({
  name: 'folioSpotlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<SpotlightPluginState>({
        key: spotlightKey,
        state: {
          init: (): SpotlightPluginState => ({
            anchorId: null,
            pmFrom: 0,
            pmTo: 0,
            blockFrom: 0,
            blockTo: 0,
            status: 'idle',
            decorations: DecorationSet.empty,
            freshToken: 0,
          }),
          apply: (tr, prev, oldState, newState: EditorState): SpotlightPluginState => {
            const meta = tr.getMeta(SPOTLIGHT_META) as SpotlightMeta | null | undefined;
            if (meta === null) {
              return {
                anchorId: null,
                pmFrom: 0,
                pmTo: 0,
                blockFrom: 0,
                blockTo: 0,
                status: 'idle',
                decorations: DecorationSet.empty,
                freshToken: prev.freshToken,
              };
            }
            if (meta) {
              const blocks = blockIndexKey.getState(newState) ?? buildBlockMap(newState.doc);
              const match = resolveAnchor(blocks, meta.spotlight);
              if (!match) {
                return {
                  anchorId: meta.anchorId,
                  pmFrom: 0,
                  pmTo: 0,
                  blockFrom: 0,
                  blockTo: 0,
                  status: 'stale',
                  decorations: DecorationSet.empty,
                  freshToken: prev.freshToken + 1,
                };
              }
              const entry = blocks.find((b) => b.ordinal === match.blockOrdinal);
              if (!entry) return prev;
              const pmFrom = charOffsetToPmPos(entry, match.charFrom, 'start');
              const pmTo = charOffsetToPmPos(entry, match.charTo, 'end');
              const decorations = buildSpotlightDecorations(
                newState.doc,
                entry.blockFrom,
                entry.blockTo,
                pmFrom,
                pmTo,
                meta.anchorId,
                true,
                meta.paragraphLabel ?? 'Active Focus',
              );
              return {
                anchorId: meta.anchorId,
                pmFrom,
                pmTo,
                blockFrom: entry.blockFrom,
                blockTo: entry.blockTo,
                status: match.tier === 'fuzzy' ? 'fuzzy' : 'resolved',
                decorations,
                freshToken: prev.freshToken + 1,
              };
            }
            if (tr.docChanged && prev.anchorId && prev.status !== 'stale') {
              const mappedFrom = tr.mapping.map(prev.pmFrom, 1);
              const mappedTo = tr.mapping.map(prev.pmTo, -1);
              const mappedBlockFrom = tr.mapping.map(prev.blockFrom, 1);
              const mappedBlockTo = tr.mapping.map(prev.blockTo, -1);
              if (mappedTo <= mappedFrom || mappedBlockTo <= mappedBlockFrom) {
                return {
                  ...prev,
                  pmFrom: 0,
                  pmTo: 0,
                  blockFrom: 0,
                  blockTo: 0,
                  status: 'stale',
                  decorations: DecorationSet.empty,
                };
              }
              const childCountChanged = newState.doc.childCount !== oldState.doc.childCount;
              const decorations = childCountChanged
                ? buildSpotlightDecorations(
                    newState.doc,
                    mappedBlockFrom,
                    mappedBlockTo,
                    mappedFrom,
                    mappedTo,
                    prev.anchorId,
                    false,
                    'Active Focus',
                  )
                : prev.decorations.map(tr.mapping, tr.doc);
              return {
                ...prev,
                pmFrom: mappedFrom,
                pmTo: mappedTo,
                blockFrom: mappedBlockFrom,
                blockTo: mappedBlockTo,
                decorations,
              };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return spotlightKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

// --- 3. Non-Destructive Inline AI Diff Decoration Plugin ---
export interface InlineDiffMeta {
  from: number;
  to: number;
  replacement: string;
}

export const inlineDiffKey = new PluginKey<DecorationSet>('folioInlineDiff');
export const INLINE_DIFF_META = 'folioInlineDiffMeta';

const dmp = new DiffMatchPatch();

type DiffHunk = [number, string];

/** Word / whitespace / single-punctuation tokens (Latin scripts). */
const DIFF_TOKEN_RE = /\s+|[A-Za-z0-9]+(?:['\u2019-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]/g;
const DIFF_TOKEN_BASE = 0xe000;
const DIFF_TOKEN_LIMIT = 0xf8ff;

function tokenizeDiff(text: string): string[] {
  return text.match(DIFF_TOKEN_RE) ?? [];
}

/**
 * Word-level diff hunks for Latin text (plan §5.5.2).
 *
 * The tokens are encoded to single characters and diffed as characters, so a
 * hunk never cuts a word in half. CJK text has no whitespace word boundaries
 * and falls back to the character-level diff.
 */
function computeDiffHunks(original: string, replacement: string): DiffHunk[] {
  if (!hasCJK(original) && !hasCJK(replacement)) {
    const mapping = new Map<string, string>();
    const encode = (tokens: string[]): string => {
      let out = '';
      for (const token of tokens) {
        let code = mapping.get(token);
        if (code === undefined) {
          if (mapping.size >= DIFF_TOKEN_LIMIT - DIFF_TOKEN_BASE) return '';
          code = String.fromCharCode(DIFF_TOKEN_BASE + mapping.size);
          mapping.set(token, code);
        }
        out += code;
      }
      return out;
    };
    const encodedOriginal = encode(tokenizeDiff(original));
    const encodedReplacement = encode(tokenizeDiff(replacement));
    if (encodedOriginal && encodedReplacement) {
      const diffs = dmp.diff_main(encodedOriginal, encodedReplacement);
      dmp.diff_cleanupSemantic(diffs);
      return diffs.map(([op, text]) => [
        op,
        Array.from(text)
          .map((ch) => mapping.get(ch) ?? ch)
          .join(''),
      ]);
    }
  }
  const diffs = dmp.diff_main(original, replacement);
  dmp.diff_cleanupSemantic(diffs);
  return diffs.map(([op, text]) => [op, text] as DiffHunk);
}

interface DiffSegment {
  charStart: number;
  charEnd: number;
  pmStart: number;
  pmEnd: number;
  isText: boolean;
}

function buildDiffSegmentMap(
  doc: PmNode,
  from: number,
  to: number,
): { text: string; segments: DiffSegment[] } {
  const segments: DiffSegment[] = [];
  let text = '';
  let seenFirstTextblock = false;

  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      if (seenFirstTextblock) {
        const charStart = text.length;
        text += '\n';
        segments.push({
          charStart,
          charEnd: text.length,
          pmStart: Math.max(from, pos),
          pmEnd: Math.min(to, pos + 1),
          isText: false,
        });
      }
      seenFirstTextblock = true;
      return true;
    }
    if (node.isText && node.text) {
      const segFrom = Math.max(pos, from);
      const segTo = Math.min(pos + node.nodeSize, to);
      if (segTo > segFrom) {
        const slice = node.text.slice(segFrom - pos, segTo - pos);
        const charStart = text.length;
        text += slice;
        segments.push({
          charStart,
          charEnd: text.length,
          pmStart: segFrom,
          pmEnd: segTo,
          isText: true,
        });
      }
      return false;
    }
    if (node.type.name === 'wikiLink') {
      const rawTarget = String(node.attrs?.rawTarget ?? '');
      const alias = node.attrs?.alias ? String(node.attrs.alias) : null;
      const label = parseWikiLinkInner(alias ? `${rawTarget}|${alias}` : rawTarget, false).displayText;
      const charStart = text.length;
      text += label;
      segments.push({
        charStart,
        charEnd: text.length,
        pmStart: Math.max(from, pos),
        pmEnd: Math.min(to, pos + node.nodeSize),
        isText: false,
      });
      return false;
    }
    if (node.type.name === 'htmlInline') {
      const raw = String(node.attrs?.raw ?? '');
      const charStart = text.length;
      text += raw;
      segments.push({
        charStart,
        charEnd: text.length,
        pmStart: Math.max(from, pos),
        pmEnd: Math.min(to, pos + node.nodeSize),
        isText: false,
      });
      return false;
    }
    if (node.type.name === 'hardBreak') {
      const charStart = text.length;
      text += ' ';
      segments.push({
        charStart,
        charEnd: text.length,
        pmStart: Math.max(from, pos),
        pmEnd: Math.min(to, pos + node.nodeSize),
        isText: false,
      });
      return false;
    }
    return true;
  });

  return { text, segments };
}

function diffCharToPm(
  segments: DiffSegment[],
  charOffset: number,
  side: 'start' | 'end',
  fallbackFrom: number,
  fallbackTo: number,
): number {
  if (segments.length === 0) return side === 'start' ? fallbackFrom : fallbackTo;
  for (const seg of segments) {
    if (charOffset >= seg.charStart && charOffset <= seg.charEnd) {
      if (seg.isText) return seg.pmStart + (charOffset - seg.charStart);
      return side === 'start' ? seg.pmStart : seg.pmEnd;
    }
  }
  const last = segments[segments.length - 1];
  return last ? last.pmEnd : fallbackTo;
}

function buildDiffDecorations(doc: PmNode, meta: InlineDiffMeta): DecorationSet {
  const from = Math.max(0, Math.min(meta.from, doc.content.size));
  const to = Math.max(from, Math.min(meta.to, doc.content.size));
  const { text: original, segments } = buildDiffSegmentMap(doc, from, to);
  const diffs = computeDiffHunks(original, meta.replacement);

  const decos: Decoration[] = [];
  let charCursor = 0;
  for (const [op, text] of diffs) {
    if (op === 0) {
      charCursor += text.length;
    } else if (op === -1) {
      const delFrom = diffCharToPm(segments, charCursor, 'start', from, to);
      const delTo = diffCharToPm(segments, charCursor + text.length, 'end', from, to);
      if (delTo > delFrom) {
        decos.push(Decoration.inline(delFrom, delTo, { class: 'pm-diff-del' }));
      }
      charCursor += text.length;
    } else if (op === 1) {
      const insPos = diffCharToPm(segments, charCursor, 'start', from, to);
      const insText = text;
      decos.push(
        Decoration.widget(
          insPos,
          () => {
            const span = document.createElement('span');
            span.className = 'pm-diff-ins';
            span.textContent = insText;
            return span;
          },
          { side: 1 },
        ),
      );
    }
  }
  return DecorationSet.create(doc, decos);
}

export const InlineDiffExtension = Extension.create({
  name: 'folioInlineDiff',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: inlineDiffKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, prev, _old, newState) => {
            const meta = tr.getMeta(INLINE_DIFF_META) as InlineDiffMeta | null | undefined;
            if (meta === null) return DecorationSet.empty;
            if (meta) return buildDiffDecorations(newState.doc, meta);
            return tr.docChanged ? prev.map(tr.mapping, tr.doc) : prev;
          },
        },
        props: {
          decorations(state) {
            return inlineDiffKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

// --- 4. Inline #tag non-mutating decoration ---
export const TagDecorationExtension = Extension.create({
  name: 'folioTagDecoration',
  addProseMirrorPlugins() {
    // The decoration set only depends on the document, so it is reused until the
    // document object actually changes (selection-only transactions keep it).
    let cachedDoc: PmNode | null = null;
    let cachedSet: DecorationSet = DecorationSet.empty;
    return [
      new Plugin({
        props: {
          decorations(state) {
            if (state.doc === cachedDoc) return cachedSet;
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name === 'codeBlock' || node.type.name === 'heading') return false;
              if (node.isText && node.text) {
                if (node.marks.some((m) => m.type.name === 'code')) return true;
                for (const m of findInlineTags(node.text)) {
                  decos.push(
                    Decoration.inline(pos + m.start, pos + m.end, {
                      class: 'pm-tag-chip',
                      'data-tag': m.tag,
                    }),
                  );
                }
              }
              return true;
            });
            cachedDoc = state.doc;
            cachedSet = DecorationSet.create(state.doc, decos);
            return cachedSet;
          },
        },
      }),
    ];
  },
});

// --- 5. CJK / IME Composition Guard ---
export const ImeGuardExtension = Extension.create<
  unknown,
  {
    composing: boolean;
    lastCompositionEndAt: number;
  }
>({
  name: 'folioImeGuard',
  addStorage() {
    return {
      composing: false,
      lastCompositionEndAt: 0,
    };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            compositionstart() {
              storage.composing = true;
              return false;
            },
            compositionupdate() {
              storage.composing = true;
              storage.lastCompositionEndAt = performance.now();
              return false;
            },
            compositionend() {
              storage.composing = false;
              storage.lastCompositionEndAt = performance.now();
              return false;
            },
          },
        },
      }),
    ];
  },
});

// --- 6. Markdown Clipboard (copy clean Markdown, paste Markdown into structured PM) ---
const MARKDOWN_PASTE_HINT_RE =
  /(^|\n)\s*(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|\|.+\|)|\[\[[^[\]\n]+?\]\]|\*\*[^*\n]+?\*\*|==[^=\n]+?==|\[[^\]]+\]\([^)]+\)/;

export const MarkdownClipboardExtension = Extension.create({
  name: 'folioMarkdownClipboard',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          clipboardTextSerializer(slice) {
            try {
              const jsonNodes: ReturnType<PmNode['toJSON']>[] = [];
              slice.content.forEach((child) => {
                jsonNodes.push(child.toJSON());
              });
              const mdast = pmToMdast({ type: 'doc', content: jsonNodes });
              return stringifyMarkdownAst(mdast).trim();
            } catch {
              return slice.content.textBetween(0, slice.content.size, '\n\n', ' ');
            }
          },
          handlePaste(view, event) {
            const cb = event.clipboardData;
            if (!cb || cb.files.length > 0) return false;
            const html = cb.getData('text/html');
            if (html && html.trim().length > 0) return false;
            const plain = cb.getData('text/plain');
            if (!plain || !MARKDOWN_PASTE_HINT_RE.test(plain)) return false;

            const { $from } = view.state.selection;
            if ($from.parent.type.name === 'codeBlock') return false;

            try {
              const parsed = mdastToPm(parseMarkdownAst(plain));
              const blocks = parsed.content ?? [];
              if (blocks.length === 0) return false;
              const schema = view.state.schema;
              if (blocks.length === 1 && blocks[0].type === 'paragraph' && blocks[0].content) {
                const inlineNodes = blocks[0].content
                  .map((n) => schema.nodeFromJSON(n))
                  .filter(Boolean);
                if (inlineNodes.length === 0) return false;
                const tr = view.state.tr.replaceSelection(new Slice(Fragment.from(inlineNodes), 0, 0));
                view.dispatch(tr.scrollIntoView());
                return true;
              }
              const blockNodes = blocks.map((b) => schema.nodeFromJSON(b));
              const tr = view.state.tr.replaceSelection(new Slice(Fragment.from(blockNodes), 0, 0));
              view.dispatch(tr.scrollIntoView());
              return true;
            } catch {
              return false;
            }
          },
        },
      }),
    ];
  },
});
