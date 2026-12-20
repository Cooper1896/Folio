import type Database from 'better-sqlite3';
import { parseMarkdownAst } from '@shared/markdown/parse';
import { computeBlocksFromMdast } from '@shared/markdown/blocks';
import { estimateTokens, truncateToTokens } from '@shared/text/tokens';
import type { AIScopeSpec, Citation, TextQuoteAnchor } from '@shared/types/ai';
import type { InMemoryVectorStore } from '../../index/vectorStore';
import { toPathKey } from '../../vault/paths';
import { retrieveHybridChunks } from './retrieval';

interface BlockSliceItem {
  blockId: string;
  nodeType: string;
  plainText: string;
}

export function formatBlockMarkedNote(bodyMarkdown: string, maxTokens: number): string {
  const ast = parseMarkdownAst(bodyMarkdown);
  const blocks = computeBlocksFromMdast(ast);
  const marked = blocks
    .filter((b) => b.plainText.trim().length > 0)
    .map((b) => `[b:${b.blockId}] ${b.plainText}`)
    .join('\n\n');
  return truncateToTokens(marked, maxTokens);
}

function formatFrontmatterSummary(frontmatterJson: string): string {
  try {
    const fm = JSON.parse(frontmatterJson) as Record<string, unknown>;
    const entries = Object.entries(fm).filter(([k, v]) => {
      if (k === 'id' || v === null || v === undefined || v === '') return false;
      if (typeof v === 'string' && v.length > 200) return false;
      return true;
    });
    if (entries.length === 0) return '';
    const lines = entries.slice(0, 12).map(([k, v]) => {
      const val = Array.isArray(v) ? v.join(', ') : String(v);
      return `${k}: ${val}`;
    });
    return `Frontmatter:\n${lines.join('\n')}`;
  } catch {
    return '';
  }
}

function packLongCurrentNote(
  db: Database.Database,
  vectors: InMemoryVectorStore,
  opts: {
    notePathKey: string;
    frontmatterJson: string;
    blocks: BlockSliceItem[];
    headings: Array<{ level: number; text: string }>;
    queryText: string;
    queryVector?: Float32Array | null;
    activeAnchor?: TextQuoteAnchor;
    excludePrivate: boolean;
    budgetTokens: number;
  },
): string {
  const parts: string[] = [];

  const fmSummary = formatFrontmatterSummary(opts.frontmatterJson);
  if (fmSummary) parts.push(fmSummary);

  if (opts.headings.length > 0) {
    const outline = opts.headings
      .slice(0, 40)
      .map((h) => `${'#'.repeat(Math.max(1, Math.min(6, h.level)))} ${h.text}`)
      .join('\n');
    parts.push(`Document Outline:\n${outline}`);
  }

  const nonEmptyBlocks = opts.blocks.filter((b) => b.plainText.trim().length > 0);
  const windowIds = new Set<string>();
  if (nonEmptyBlocks.length > 0) {
    let centerIdx = 0;
    if (opts.activeAnchor?.blockId) {
      const found = nonEmptyBlocks.findIndex((b) => b.blockId === opts.activeAnchor!.blockId);
      if (found >= 0) centerIdx = found;
    }
    const start = Math.max(0, centerIdx - 10);
    const end = Math.min(nonEmptyBlocks.length, centerIdx + 11);
    const windowBlocks = nonEmptyBlocks.slice(start, end);
    for (const b of windowBlocks) windowIds.add(b.blockId);
    const windowText = windowBlocks.map((b) => `[b:${b.blockId}] ${b.plainText}`).join('\n\n');
    parts.push(`Active Context Window:\n${windowText}`);
  }

  const rrfChunks = retrieveHybridChunks(db, vectors, {
    query: opts.queryText,
    queryVector: opts.queryVector,
    allowedNotes: new Set([opts.notePathKey]),
    excludePrivate: opts.excludePrivate,
    limit: 6,
    maxPerNote: 6,
  });
  const extraChunks = rrfChunks.filter((c) => c.blockIds.some((id) => !windowIds.has(id)));
  if (extraChunks.length > 0) {
    const chunkText = extraChunks
      .map((c) => (c.headingPath ? `[${c.headingPath}]\n${c.text}` : c.text))
      .join('\n\n');
    parts.push(`Relevant Note Sections:\n${chunkText}`);
  }

  return truncateToTokens(parts.join('\n\n'), opts.budgetTokens);
}

export interface AssembledContext {
  contextXml: string;
  sources: Citation[];
}

export function assembleContext(
  db: Database.Database,
  vectors: InMemoryVectorStore,
  opts: {
    scope: AIScopeSpec;
    prompt: string;
    editorSnapshot?: { relPath: string; bodyMarkdown: string };
    secondaryBody?: string;
    activeAnchor?: TextQuoteAnchor;
    excludePrivate: boolean;
    queryVector?: Float32Array | null;
  },
): AssembledContext {
  const scopes = new Set(opts.scope.scopes);
  const sources: Citation[] = [];
  const xmlBlocks: string[] = [];

  const pushSource = (
    noteRelPath: string,
    noteTitle: string,
    text: string,
    extra?: { headingPath?: string; blockId?: string },
  ) => {
    const sourceIndex = sources.length + 1;
    sources.push({
      sourceIndex,
      noteRelPath,
      noteTitle,
      headingPath: extra?.headingPath,
      blockId: extra?.blockId,
      snippet: text.replace(/\[b:[^\]]+\]\s*/g, '').slice(0, 180),
    });
    const attrs = [
      `id="S${sourceIndex}"`,
      `title="${noteTitle.replace(/"/g, '&quot;')}"`,
      `path="${noteRelPath.replace(/"/g, '&quot;')}"`,
      extra?.headingPath ? `heading="${extra.headingPath.replace(/"/g, '&quot;')}"` : '',
      extra?.blockId ? `block="${extra.blockId}"` : '',
    ]
      .filter(Boolean)
      .join(' ');
    xmlBlocks.push(`<source ${attrs}>\n${text}\n</source>`);
  };

  // Synthesis mode (both notes side by side)
  if (opts.scope.currentNotePath && opts.scope.secondaryNotePath && opts.secondaryBody !== undefined) {
    const leftKey = toPathKey(opts.scope.secondaryNotePath);
    const rightKey = toPathKey(opts.scope.currentNotePath);
    const leftMeta = db.prepare('SELECT title FROM notes WHERE path_key = ?').get(leftKey) as { title: string } | undefined;
    const rightMeta = db.prepare('SELECT title FROM notes WHERE path_key = ?').get(rightKey) as { title: string } | undefined;

    if (opts.editorSnapshot?.bodyMarkdown !== undefined) {
      pushSource(
        opts.scope.currentNotePath,
        rightMeta?.title ?? opts.scope.currentNotePath,
        formatBlockMarkedNote(opts.editorSnapshot.bodyMarkdown, 4250),
      );
    }
    pushSource(
      opts.scope.secondaryNotePath,
      leftMeta?.title ?? opts.scope.secondaryNotePath,
      formatBlockMarkedNote(opts.secondaryBody, 4250),
    );
    return { contextXml: xmlBlocks.join('\n\n'), sources };
  }

  // Plan §5.1.3 — scope token budgets.
  //   @Current Note only            -> 8,500
  //   @Current Note + @Linked Notes -> current 5,000 + linked 3,500
  //   @Whole Vault + @Current Note  -> current 3,500 + vault 5,000
  //   @Whole Vault alone            -> vault 6,500
  const currentBudget = scopes.has('vault') ? 3500 : scopes.has('linked') ? 5000 : 8500;
  const linkedBudget = 3500;
  const vaultBudget = scopes.has('current') ? 5000 : 6500;
  const queryText = opts.activeAnchor
    ? `${opts.prompt} ${opts.activeAnchor.quoteText}`
    : opts.prompt;
  let currentKey: string | null = null;

  if (scopes.has('current') && opts.scope.currentNotePath) {
    currentKey = toPathKey(opts.scope.currentNotePath);
    const row = db
      .prepare('SELECT title, rel_path, is_private, frontmatter_json FROM notes WHERE path_key = ?')
      .get(currentKey) as
      | { title: string; rel_path: string; is_private: number; frontmatter_json: string }
      | undefined;

    if (row && (!opts.excludePrivate || row.is_private === 0)) {
      let blocks: BlockSliceItem[];
      let headings: Array<{ level: number; text: string }>;

      if (opts.editorSnapshot?.bodyMarkdown !== undefined) {
        const ast = parseMarkdownAst(opts.editorSnapshot.bodyMarkdown);
        const computed = computeBlocksFromMdast(ast);
        blocks = computed.map((b) => ({
          blockId: b.blockId,
          nodeType: b.nodeType,
          plainText: b.plainText,
        }));
        headings = [];
        let cursor = 0;
        for (const child of ast.children) {
          if (child.type === 'yaml' || child.type === 'thematicBreak') continue;
          const b = computed[cursor++];
          if (child.type === 'heading' && b) {
            headings.push({ level: child.depth, text: b.plainText });
          }
        }
      } else {
        const dbBlocks = db
          .prepare(
            `SELECT block_id, node_type, plain_text
             FROM note_blocks
             WHERE note_path_key = ?
             ORDER BY ordinal ASC`,
          )
          .all(currentKey) as Array<{ block_id: string; node_type: string; plain_text: string }>;
        blocks = dbBlocks.map((b) => ({
          blockId: b.block_id,
          nodeType: b.node_type,
          plainText: b.plain_text,
        }));
        headings = db
          .prepare('SELECT level, text FROM note_headings WHERE note_path_key = ? ORDER BY ordinal ASC')
          .all(currentKey) as Array<{ level: number; text: string }>;
      }

      const fullMarked = blocks
        .filter((b) => b.plainText.trim().length > 0)
        .map((b) => `[b:${b.blockId}] ${b.plainText}`)
        .join('\n\n');

      const packedText =
        estimateTokens(fullMarked) <= currentBudget
          ? fullMarked
          : packLongCurrentNote(db, vectors, {
              notePathKey: currentKey,
              frontmatterJson: row.frontmatter_json,
              blocks,
              headings,
              queryText,
              queryVector: opts.queryVector,
              activeAnchor: opts.activeAnchor,
              excludePrivate: opts.excludePrivate,
              budgetTokens: currentBudget,
            });

      pushSource(row.rel_path, row.title, packedText);
    }
  }

  if (scopes.has('linked') && currentKey) {
    const neighborRows = db
      .prepare(
        `SELECT DISTINCT resolved_path_key AS pk FROM wiki_links WHERE source_path_key = ? AND resolved_path_key IS NOT NULL
         UNION
         SELECT DISTINCT source_path_key AS pk FROM wiki_links WHERE resolved_path_key = ?`,
      )
      .all(currentKey, currentKey) as Array<{ pk: string }>;
    const allowed = new Set(neighborRows.map((r) => r.pk).filter((pk) => pk !== currentKey));
    if (allowed.size > 0) {
      const chunks = retrieveHybridChunks(db, vectors, {
        query: queryText,
        queryVector: opts.queryVector,
        allowedNotes: allowed,
        excludePrivate: opts.excludePrivate,
        limit: 8,
        maxPerNote: 3,
      });
      let remaining = linkedBudget;
      for (const c of chunks) {
        if (remaining <= 32) break;
        const text = truncateToTokens(c.text, remaining);
        remaining -= estimateTokens(text);
        pushSource(c.noteRelPath, c.noteTitle, text, {
          headingPath: c.headingPath,
          blockId: c.blockIds[0],
        });
      }
    }
  }

  if (scopes.has('vault')) {
    const chunks = retrieveHybridChunks(db, vectors, {
      query: queryText,
      queryVector: opts.queryVector,
      excludePrivate: opts.excludePrivate,
      limit: 10,
      maxPerNote: 3,
    });
    let remaining = vaultBudget;
    for (const c of chunks) {
      if (currentKey && c.notePathKey === currentKey && scopes.has('current')) continue;
      if (remaining <= 32) break;
      const text = truncateToTokens(c.text, remaining);
      remaining -= estimateTokens(text);
      pushSource(c.noteRelPath, c.noteTitle, text, {
        headingPath: c.headingPath,
        blockId: c.blockIds[0],
      });
    }
  }

  return { contextXml: xmlBlocks.join('\n\n'), sources };
}
