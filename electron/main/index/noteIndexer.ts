import type Database from 'better-sqlite3';
import { splitFrontmatter, extractFrontmatterWikiLinks } from '@shared/markdown/frontmatter';
import { parseMarkdownAst } from '@shared/markdown/parse';
import { computeBlocksFromMdast, normalizeBlockText, slugifyHeading } from '@shared/markdown/blocks';
import { extractWikiLinksFromText, parseWikiLinkInner } from '@shared/markdown/wikiLink';
import { extractTagsFromText } from '@shared/markdown/tags';
import { extractPlainTextFromMdast } from '@shared/markdown/plaintext';
import { countWords } from '@shared/text/cjk';
import { parseDailyDateFromPath } from '@shared/dates';
import { MAX_FTS_BODY_BYTES } from '@shared/constants';
import { decodeTextBuffer } from '../vault/textCodec';
import { getFolder, getStem, toPathKey } from '../vault/paths';
import { deterministicUid, sha256Hex } from '../util/hash';
import { chunkNoteBlocks } from './chunker';
import { resolveTargetPathKey } from './linkResolver';
import type { RootContent } from 'mdast';

export interface IndexNoteInput {
  relPath: string;
  buffer: Buffer;
  sizeBytes: number;
  mtimeMs: number;
  birthtimeMs?: number;
  privateFolders?: string[];
  hasConflictSibling?: boolean;
}

export function indexNoteInDb(db: Database.Database, input: IndexNoteInput): { pathKey: string; bodyHash: string } {
  const pathKey = toPathKey(input.relPath);
  const folder = getFolder(input.relPath);
  const stem = getStem(input.relPath);
  const contentHash = sha256Hex(input.buffer);
  const decoded = decodeTextBuffer(input.buffer);
  const { data: fm, body } = splitFrontmatter(decoded.text);
  const bodyHash = sha256Hex(body);

  const ast = parseMarkdownAst(body);
  const blocks = computeBlocksFromMdast(ast);

  const firstH1Node = ast.children.find(
    (c): c is Extract<RootContent, { type: 'heading' }> => c.type === 'heading' && c.depth === 1,
  );
  const firstH1Raw = firstH1Node ? normalizeBlockText(extractPlainTextFromMdast(firstH1Node)) : '';
  const firstH1 = firstH1Raw || undefined;
  const fmTitle = typeof fm.title === 'string' && fm.title.trim() ? fm.title.trim() : null;
  const title = fmTitle ?? firstH1 ?? stem;

  const plainBodyAll = blocks
    .map((b) => b.plainText)
    .filter(Boolean)
    .join('\n');
  const excerpt = plainBodyAll.replace(/\s+/g, ' ').trim().slice(0, 240);
  const wordCount = countWords(plainBodyAll);
  const charCount = plainBodyAll.length;

  const uid = typeof fm.id === 'string' && fm.id.trim() ? fm.id.trim() : deterministicUid(pathKey);
  const createdAt =
    typeof fm.created === 'string'
      ? fm.created
      : input.birthtimeMs
        ? new Date(input.birthtimeMs).toISOString()
        : null;
  const updatedAt =
    typeof fm.updated === 'string' ? fm.updated : new Date(input.mtimeMs).toISOString();

  const dailyDate = parseDailyDateFromPath(input.relPath);
  const isDaily = dailyDate ? 1 : 0;
  const isPinned = fm.pinned === true ? 1 : 0;

  const privateFolders = (input.privateFolders ?? []).map((f) => f.replace(/\\/g, '/').toLowerCase().replace(/^\/+|\/+$/g, '')).filter(Boolean);
  const isPrivate = privateFolders.some((pf) => pathKey === pf || pathKey.startsWith(`${pf}/`)) ? 1 : 0;

  // Aliases
  const aliases: string[] = [];
  if (typeof fm.aliases === 'string') aliases.push(fm.aliases);
  else if (Array.isArray(fm.aliases)) {
    for (const a of fm.aliases) if (typeof a === 'string' && a.trim()) aliases.push(a.trim());
  }

  // Tags (frontmatter + inline)
  const fmTags = new Set<string>();
  if (typeof fm.tags === 'string') {
    fm.tags
      .split(/[,\s]+/)
      .map((t) => t.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => fmTags.add(t));
  } else if (Array.isArray(fm.tags)) {
    for (const t of fm.tags) {
      if (typeof t === 'string' && t.trim()) fmTags.add(t.replace(/^#/, '').trim().toLowerCase());
    }
  }
  const inlineTags = new Set<string>();
  for (const b of blocks) {
    if (b.nodeType === 'codeBlock' || b.nodeType === 'heading') continue;
    for (const t of extractTagsFromText(b.plainText)) inlineTags.add(t);
  }

  // Headings
  const headings: Array<{ ordinal: number; level: number; text: string; slug: string; blockId: string; lineStart: number }> = [];
  let hOrd = 0;
  let blockCursor = 0;
  for (const child of ast.children) {
    if (child.type === 'yaml' || child.type === 'thematicBreak') continue;
    const b = blocks[blockCursor++];
    if (child.type === 'heading' && b) {
      headings.push({
        ordinal: hOrd++,
        level: child.depth,
        text: b.plainText,
        slug: slugifyHeading(b.plainText),
        blockId: b.blockId,
        lineStart: b.lineStart,
      });
    }
  }

  // Wiki links (body + frontmatter)
  const links: Array<{
    sourceBlockId: string | null;
    rawTarget: string;
    targetStem: string;
    targetStemLower: string;
    targetHeading: string | null;
    targetBlockRef: string | null;
    alias: string | null;
    isEmbed: number;
    origin: 'body' | 'frontmatter';
    contextSnippet: string;
  }> = [];

  for (const fmLink of extractFrontmatterWikiLinks(fm)) {
    const parsed = parseWikiLinkInner(fmLink.rawTarget, false);
    if (!parsed.targetStem) continue;
    links.push({
      sourceBlockId: null,
      rawTarget: fmLink.rawTarget,
      targetStem: parsed.targetStem,
      targetStemLower: parsed.targetStem.toLowerCase(),
      targetHeading: parsed.targetHeading,
      targetBlockRef: parsed.targetBlockRef,
      alias: parsed.alias,
      isEmbed: 0,
      origin: 'frontmatter',
      contextSnippet: `${fmLink.key}: [[${fmLink.rawTarget}]]`,
    });
  }

  // Walk body AST nodes matching blocks
  const bodyNodes = ast.children.filter((c) => c.type !== 'yaml' && c.type !== 'thematicBreak');
  const tasks: Array<{
    taskId: string;
    blockId: string;
    lineNumber: number;
    itemOrdinal: number;
    checked: number;
    text: string;
    dueDate: string | null;
    linkedTargetsJson: string;
  }> = [];

  bodyNodes.forEach((node: RootContent, i: number) => {
    const block = blocks[i];
    if (!block) return;

    if (node.type !== 'code') {
      const rawTextSlice = extractRawMarkdownWikiSource(node);
      const found = extractWikiLinksFromText(rawTextSlice);
      for (const parsed of found) {
        if (!parsed.targetStem) continue;
        // Skip database embeds from note-to-note graph
        if (parsed.isEmbed && parsed.targetStem.toLowerCase().endsWith('.folio.yaml')) continue;
        links.push({
          sourceBlockId: block.blockId,
          rawTarget: parsed.rawInner.split('|')[0].trim(),
          targetStem: parsed.targetStem,
          targetStemLower: parsed.targetStem.toLowerCase(),
          targetHeading: parsed.targetHeading,
          targetBlockRef: parsed.targetBlockRef,
          alias: parsed.alias,
          isEmbed: parsed.isEmbed ? 1 : 0,
          origin: 'body',
          contextSnippet: block.plainText.slice(0, 220),
        });
      }
    }

    if (node.type === 'list') {
      let itemOrd = 0;
      for (const li of node.children) {
        if (typeof li.checked === 'boolean') {
          const itemText = li.children
            .map((c) => extractPlainTextFromMdast(c))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          const dueMatch = /(?:due:|@)(\d{4}-\d{2}-\d{2})/.exec(itemText);
          const itemRaw = extractRawMarkdownWikiSource(li);
          const taskLinks = extractWikiLinksFromText(itemRaw).map((l) => l.targetStem);
          tasks.push({
            taskId: `${pathKey}::${block.blockId}::${itemOrd}`,
            blockId: block.blockId,
            lineNumber: li.position?.start.line ?? block.lineStart,
            itemOrdinal: itemOrd,
            checked: li.checked ? 1 : 0,
            text: itemText,
            dueDate: dueMatch ? dueMatch[1] : null,
            linkedTargetsJson: JSON.stringify(taskLinks),
          });
        }
        itemOrd++;
      }
    }
  });

  const chunks = chunkNoteBlocks(pathKey, blocks);
  const ftsBody = plainBodyAll.slice(0, MAX_FTS_BODY_BYTES);
  const allTagList = Array.from(new Set([...fmTags, ...inlineTags])).join(' ');
  const headingText = headings.map((h) => h.text).join(' ');

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO notes (
        path_key, note_uid, rel_path, folder, filename_stem, stem_lower, title,
        frontmatter_json, excerpt, word_count, char_count, size_bytes, mtime_ms,
        content_hash, body_hash, eol, has_bom, created_at, updated_at,
        is_daily, daily_date, is_pinned, is_private, has_conflict_sibling
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?
      )
      ON CONFLICT(path_key) DO UPDATE SET
        note_uid=excluded.note_uid,
        rel_path=excluded.rel_path,
        folder=excluded.folder,
        filename_stem=excluded.filename_stem,
        stem_lower=excluded.stem_lower,
        title=excluded.title,
        frontmatter_json=excluded.frontmatter_json,
        excerpt=excluded.excerpt,
        word_count=excluded.word_count,
        char_count=excluded.char_count,
        size_bytes=excluded.size_bytes,
        mtime_ms=excluded.mtime_ms,
        content_hash=excluded.content_hash,
        body_hash=excluded.body_hash,
        eol=excluded.eol,
        has_bom=excluded.has_bom,
        created_at=excluded.created_at,
        updated_at=excluded.updated_at,
        is_daily=excluded.is_daily,
        daily_date=excluded.daily_date,
        is_pinned=excluded.is_pinned,
        is_private=excluded.is_private,
        has_conflict_sibling=excluded.has_conflict_sibling`,
    ).run(
      pathKey,
      uid,
      input.relPath,
      folder,
      stem,
      stem.toLowerCase(),
      title,
      JSON.stringify(fm),
      excerpt,
      wordCount,
      charCount,
      input.sizeBytes,
      input.mtimeMs,
      contentHash,
      bodyHash,
      decoded.eol,
      decoded.hasBom ? 1 : 0,
      createdAt,
      updatedAt,
      isDaily,
      dailyDate,
      isPinned,
      isPrivate,
      input.hasConflictSibling ? 1 : 0,
    );

    db.prepare('DELETE FROM note_aliases WHERE note_path_key = ?').run(pathKey);
    const insAlias = db.prepare('INSERT OR IGNORE INTO note_aliases (note_path_key, alias, alias_lower) VALUES (?, ?, ?)');
    for (const a of aliases) insAlias.run(pathKey, a, a.toLowerCase());

    db.prepare('DELETE FROM note_tags WHERE note_path_key = ?').run(pathKey);
    const insTag = db.prepare('INSERT OR IGNORE INTO note_tags (note_path_key, tag, source) VALUES (?, ?, ?)');
    for (const t of fmTags) insTag.run(pathKey, t, 'frontmatter');
    for (const t of inlineTags) insTag.run(pathKey, t, 'inline');

    db.prepare('DELETE FROM note_headings WHERE note_path_key = ?').run(pathKey);
    const insHeading = db.prepare(
      'INSERT INTO note_headings (note_path_key, ordinal, level, text, slug, block_id, line_start) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const h of headings) insHeading.run(pathKey, h.ordinal, h.level, h.text, h.slug, h.blockId, h.lineStart);

    db.prepare('DELETE FROM note_blocks WHERE note_path_key = ?').run(pathKey);
    const insBlock = db.prepare(
      `INSERT INTO note_blocks (
        note_path_key, block_id, explicit_anchor, ordinal, node_type, heading_path, plain_text, text_hash, line_start, line_end
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const b of blocks) {
      insBlock.run(
        pathKey,
        b.blockId,
        b.explicitAnchor,
        b.ordinal,
        b.nodeType,
        b.headingPath,
        b.plainText,
        sha256Hex(b.plainText),
        b.lineStart,
        b.lineEnd,
      );
    }

    db.prepare('DELETE FROM wiki_links WHERE source_path_key = ?').run(pathKey);
    const insLink = db.prepare(
      `INSERT INTO wiki_links (
        source_path_key, source_block_id, ordinal, raw_target, target_stem, target_stem_lower,
        target_heading, target_block_ref, alias, is_embed, origin, resolved_path_key, context_snippet
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    links.forEach((l, ord) => {
      const resolved = resolveTargetPathKey(db, pathKey, l.targetStem);
      insLink.run(
        pathKey,
        l.sourceBlockId,
        ord,
        l.rawTarget,
        l.targetStem,
        l.targetStemLower,
        l.targetHeading,
        l.targetBlockRef,
        l.alias,
        l.isEmbed,
        l.origin,
        resolved,
        l.contextSnippet,
      );
    });

    db.prepare('DELETE FROM tasks WHERE note_path_key = ?').run(pathKey);
    const insTask = db.prepare(
      `INSERT INTO tasks (task_id, note_path_key, block_id, line_number, item_ordinal, checked, text, due_date, linked_targets_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const t of tasks) {
      insTask.run(t.taskId, pathKey, t.blockId, t.lineNumber, t.itemOrdinal, t.checked, t.text, t.dueDate, t.linkedTargetsJson);
    }

    // FTS5 update
    db.prepare('DELETE FROM notes_fts WHERE path_key = ?').run(pathKey);
    db.prepare('INSERT INTO notes_fts (path_key, title, aliases, tags, headings, body) VALUES (?, ?, ?, ?, ?, ?)').run(
      pathKey,
      title,
      aliases.join(' '),
      allTagList,
      headingText,
      ftsBody,
    );

    db.prepare('DELETE FROM notes_fts_cjk WHERE path_key = ?').run(pathKey);
    db.prepare('INSERT INTO notes_fts_cjk (path_key, title, body) VALUES (?, ?, ?)').run(pathKey, title, ftsBody);

    // Chunks + chunk FTS5
    db.prepare('DELETE FROM rag_chunks WHERE note_path_key = ?').run(pathKey);
    db.prepare('DELETE FROM chunks_fts WHERE note_path_key = ?').run(pathKey);
    db.prepare('DELETE FROM chunks_fts_cjk WHERE note_path_key = ?').run(pathKey);

    const insChunk = db.prepare(
      `INSERT INTO rag_chunks (chunk_id, note_path_key, ordinal, heading_path, block_ids_json, text, text_hash, token_estimate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insChunkFts = db.prepare('INSERT INTO chunks_fts (chunk_id, note_path_key, heading_path, text) VALUES (?, ?, ?, ?)');
    const insChunkCjk = db.prepare('INSERT INTO chunks_fts_cjk (chunk_id, note_path_key, text) VALUES (?, ?, ?)');

    for (const c of chunks) {
      insChunk.run(c.chunkId, c.notePathKey, c.ordinal, c.headingPath, JSON.stringify(c.blockIds), c.text, c.textHash, c.tokenEstimate);
      insChunkFts.run(c.chunkId, c.notePathKey, c.headingPath, c.text);
      insChunkCjk.run(c.chunkId, c.notePathKey, c.text);
    }
  });

  tx();
  return { pathKey, bodyHash };
}

function extractRawMarkdownWikiSource(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { type?: string; value?: string; children?: unknown[] };
  if (n.type === 'code' || n.type === 'inlineCode' || n.type === 'yaml' || n.type === 'html') return '';
  if (typeof n.value === 'string') return n.value;
  if (Array.isArray(n.children)) {
    return n.children.map(extractRawMarkdownWikiSource).join(' ');
  }
  return '';
}

export function removeNoteFromDb(db: Database.Database, pathKey: string): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM notes_fts WHERE path_key = ?').run(pathKey);
    db.prepare('DELETE FROM notes_fts_cjk WHERE path_key = ?').run(pathKey);
    db.prepare('DELETE FROM chunks_fts WHERE note_path_key = ?').run(pathKey);
    db.prepare('DELETE FROM chunks_fts_cjk WHERE note_path_key = ?').run(pathKey);
    db.prepare('DELETE FROM notes WHERE path_key = ?').run(pathKey);
  });
  tx();
}
