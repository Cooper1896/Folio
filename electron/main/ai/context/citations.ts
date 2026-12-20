import type Database from 'better-sqlite3';
import type { Citation } from '@shared/types/ai';

export interface VerifiedCitationResult {
  markdown: string;
  citations: Citation[];
}

interface NoteLookupRow {
  path_key: string;
  rel_path: string;
  title: string;
  stem_lower: string;
  excerpt: string;
}

export function verifyAndNormalizeCitations(
  db: Database.Database,
  rawMarkdown: string,
  retrievedSources: Citation[],
): VerifiedCitationResult {
  const byIndex = new Map(retrievedSources.map((s) => [s.sourceIndex, s]));
  const used = new Map<string, Citation>();

  // Load notes + aliases for verification
  const allNotes = db
    .prepare('SELECT path_key, rel_path, title, stem_lower, excerpt FROM notes')
    .all() as NoteLookupRow[];
  const byTitle = new Map<string, NoteLookupRow>();
  const byStem = new Map<string, NoteLookupRow>();
  const byPathKey = new Map<string, NoteLookupRow>();
  for (const n of allNotes) {
    byPathKey.set(n.path_key, n);
    if (!byTitle.has(n.title.toLowerCase())) {
      byTitle.set(n.title.toLowerCase(), n);
    }
    if (!byStem.has(n.stem_lower)) {
      byStem.set(n.stem_lower, n);
    }
  }

  const aliasRows = db
    .prepare('SELECT note_path_key, alias_lower FROM note_aliases')
    .all() as Array<{ note_path_key: string; alias_lower: string }>;
  const byAlias = new Map<string, NoteLookupRow>();
  for (const a of aliasRows) {
    if (!byAlias.has(a.alias_lower)) {
      const note = byPathKey.get(a.note_path_key);
      if (note) byAlias.set(a.alias_lower, note);
    }
  }

  // Split by fenced code blocks and inline code so code segments are never rewritten
  const segments = rawMarkdown.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  const processed = segments.map((seg, idx) => {
    if (idx % 2 === 1) return seg;

    // 1. Replace [S1] tokens with [[Title]]
    let text = seg.replace(/\[S(\d+)\]/g, (full, numStr: string) => {
      const src = byIndex.get(Number(numStr));
      if (!src) return full;
      used.set(src.noteRelPath.toLowerCase(), src);
      return `[[${src.noteTitle}]]`;
    });

    // 2. Verify [[Title]] / [[Stem]] / [[Alias]] links against SQLite notes & note_aliases
    text = text.replace(/\[\[([^[\]\n]+?)\]\]/g, (full, inner: string) => {
      const pipeIdx = inner.indexOf('|');
      const targetPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
      const aliasPart = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : null;
      const stem = targetPart.split('#')[0].replace(/\.md$/i, '').trim();
      const stemLower = stem.toLowerCase();
      const stemBaseLower = (stem.split('/').pop() ?? stem).toLowerCase();

      const hit =
        byTitle.get(stemLower) ??
        byStem.get(stemLower) ??
        byStem.get(stemBaseLower) ??
        byAlias.get(stemLower);

      if (!hit) {
        // Strip bracket formatting for unverified hallucinations
        return aliasPart || stem;
      }

      const key = hit.rel_path.toLowerCase();
      if (!used.has(key)) {
        const existingSrc = retrievedSources.find((s) => s.noteRelPath.toLowerCase() === key);
        used.set(
          key,
          existingSrc ?? {
            sourceIndex: used.size + 1,
            noteRelPath: hit.rel_path,
            noteTitle: hit.title,
            snippet: hit.excerpt.slice(0, 140),
          },
        );
      }
      return full;
    });

    return text;
  });

  const citations = Array.from(used.values()).map((c, idx) => ({ ...c, sourceIndex: idx + 1 }));
  return { markdown: processed.join(''), citations };
}
