import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { verifyAndNormalizeCitations } from '@main/ai/context/citations';
import type { Citation } from '@shared/types/ai';

function createFakeCitationDb(
  notes: Array<{ path_key: string; rel_path: string; title: string; stem_lower: string; excerpt: string }>,
  aliases: Array<{ note_path_key: string; alias_lower: string }>,
): Database.Database {
  return {
    prepare(sql: string) {
      return {
        all() {
          if (sql.includes('FROM notes')) return notes;
          if (sql.includes('FROM note_aliases')) return aliases;
          return [];
        },
      };
    },
  } as unknown as Database.Database;
}

describe('AI citation verification & normalization (A-09)', () => {
  const db = createFakeCitationDb(
    [
      {
        path_key: '01 architecture/crdt merge notes.md',
        rel_path: '01 Architecture/CRDT Merge Notes.md',
        title: 'CRDT Merge Notes Title',
        stem_lower: 'crdt merge notes',
        excerpt: 'Tombstone compaction invariant',
      },
      {
        path_key: '02 literature/evergreen notes.md',
        rel_path: '02 Literature/Evergreen Notes.md',
        title: 'Evergreen Notes',
        stem_lower: 'evergreen notes',
        excerpt: 'Concept-oriented atomic notes',
      },
    ],
    [{ note_path_key: '01 architecture/crdt merge notes.md', alias_lower: 'crdt spec' }],
  );

  const retrieved: Citation[] = [
    {
      sourceIndex: 1,
      noteRelPath: '01 Architecture/CRDT Merge Notes.md',
      noteTitle: 'CRDT Merge Notes Title',
      snippet: 'Tombstone compaction invariant',
    },
  ];

  it('normalizes [S#] to [[Title]], verifies stem/alias links, and strips hallucinated links', () => {
    const raw =
      'See [S1] for details. Also [[CRDT Merge Notes]] and [[CRDT Spec|the spec]] and [[Evergreen Notes#Summary]]. Fake [[Nonexistent Hallucination|bad link]] and [[Ghost Note]].';
    const res = verifyAndNormalizeCitations(db, raw, retrieved);

    expect(res.markdown).toContain('[[CRDT Merge Notes Title]]');
    expect(res.markdown).toContain('[[CRDT Merge Notes]]');
    expect(res.markdown).toContain('[[CRDT Spec|the spec]]');
    expect(res.markdown).toContain('[[Evergreen Notes#Summary]]');
    expect(res.markdown).not.toContain('[[Nonexistent Hallucination');
    expect(res.markdown).toContain('bad link');
    expect(res.markdown).not.toContain('[[Ghost Note]]');
    expect(res.markdown).toContain('Ghost Note');
    expect(res.citations.map((c) => c.noteRelPath)).toEqual([
      '01 Architecture/CRDT Merge Notes.md',
      '02 Literature/Evergreen Notes.md',
    ]);
  });

  it('never rewrites [S#] or [[...]] inside fenced or inline code blocks', () => {
    const raw = [
      'Prose [S1] outside code.',
      'Inline `[S1] and [[Ghost Note]]` stays intact.',
      '```md',
      'Fenced [S1] and [[Unknown Code Link]] stays intact.',
      '```',
    ].join('\n');

    const res = verifyAndNormalizeCitations(db, raw, retrieved);
    expect(res.markdown).toContain('Prose [[CRDT Merge Notes Title]] outside code.');
    expect(res.markdown).toContain('`[S1] and [[Ghost Note]]`');
    expect(res.markdown).toContain('Fenced [S1] and [[Unknown Code Link]] stays intact.');
  });
});
