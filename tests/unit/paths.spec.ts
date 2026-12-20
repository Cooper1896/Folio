import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertInsideVaultReal,
  getFolder,
  getStem,
  isDatabasePath,
  isMarkdownPath,
  normalizeRelPath,
  sanitizeFilename,
  toAbsInVault,
  toPathKey,
  toPosix,
  toRelFromAbs,
} from '@main/vault/paths';

describe('vault path utilities', () => {
  it('normalizes separators, Unicode NFC, and case-insensitive pathKeys', () => {
    expect(toPosix('01 Architecture\\Note.md')).toBe('01 Architecture/Note.md');
    expect(normalizeRelPath('/01 Architecture//Sub/../Note.md')).toBe('01 Architecture/Note.md');
    expect(toPathKey('01 Architecture\\Note.MD')).toBe('01 architecture/note.md');

    const nfd = 'Cafe\u0301/Note.md';
    expect(normalizeRelPath(nfd)).toBe('Caf\u00e9/Note.md');
  });

  it('rejects path traversal and escaping paths', () => {
    expect(() => normalizeRelPath('../secret.md')).toThrow(/Invalid relative vault path/);
    expect(() => normalizeRelPath('')).toThrow(/Invalid relative vault path/);
    expect(() => normalizeRelPath('.')).toThrow(/Invalid relative vault path/);

    const root = path.resolve('sample-vault');
    expect(() => toRelFromAbs(root, path.resolve(root, '..', 'outside.md'))).toThrow(/escapes vault root/);
    expect(() => toAbsInVault(root, '../../outside.md')).toThrow(/Invalid relative vault path/);
  });

  it('resolves folders, stems, file extensions, and sanitized filenames', () => {
    expect(getFolder('01 Architecture/Note.md')).toBe('01 Architecture');
    expect(getFolder('Root.md')).toBe('');
    expect(getStem('Databases/Roadmap.folio.yaml')).toBe('Roadmap');
    expect(getStem('01 Architecture/CRDT Merge Notes.md')).toBe('CRDT Merge Notes');
    expect(isMarkdownPath('Note.MD')).toBe(true);
    expect(isMarkdownPath('Db.folio.yaml')).toBe(false);
    expect(isDatabasePath('Databases/Q1.FOLIO.YAML')).toBe(true);
    expect(sanitizeFilename('  My <Unsafe>: Title? / Test... ')).toBe('My Unsafe Title Test');
    expect(sanitizeFilename('   ')).toBe('Untitled');
  });

  it('verifies realpath containment inside vault root', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-paths-'));
    try {
      const sub = path.join(tmp, 'notes');
      fs.mkdirSync(sub, { recursive: true });
      const file = path.join(sub, 'ok.md');
      fs.writeFileSync(file, '# OK\n', 'utf8');

      const resolved = await assertInsideVaultReal(tmp, 'notes/ok.md');
      expect(resolved.toLowerCase()).toBe(fs.realpathSync(file).toLowerCase());

      const nonExistent = await assertInsideVaultReal(tmp, 'notes/future.md');
      expect(nonExistent.toLowerCase()).toContain('future.md');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
