import path from 'node:path';
import fs from 'node:fs/promises';

export function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function normalizeRelPath(relPath: string): string {
  // Reject control/null characters, Windows drive letters (C:\..., C:foo), and UNC prefixes
  if (hasControlChars(relPath) || /^[A-Za-z]:/.test(relPath) || /^(\\\\|\/\/)/.test(relPath)) {
    throw new Error(`Invalid relative vault path: ${relPath}`);
  }
  const cleaned = toPosix(relPath)
    .normalize('NFC')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/');
  const norm = path.posix.normalize(cleaned);
  if (
    norm === '.' ||
    norm === '' ||
    norm.startsWith('..') ||
    path.posix.isAbsolute(norm) ||
    /^[A-Za-z]:/.test(norm)
  ) {
    throw new Error(`Invalid relative vault path: ${relPath}`);
  }
  return norm;
}

export function toPathKey(relPath: string): string {
  return normalizeRelPath(relPath).toLowerCase();
}

export function toRelFromAbs(vaultRoot: string, absPath: string): string {
  const rel = path.relative(vaultRoot, absPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes vault root: ${absPath}`);
  }
  return normalizeRelPath(rel);
}

export function toAbsInVault(vaultRoot: string, relPath: string): string {
  const normRel = normalizeRelPath(relPath);
  const absRoot = path.resolve(vaultRoot);
  const abs = path.resolve(absRoot, ...normRel.split('/'));
  const relCheck = path.relative(absRoot, abs);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error(`Path escapes vault root: ${relPath}`);
  }
  return abs;
}

export async function assertInsideVaultReal(vaultRoot: string, relPath: string): Promise<string> {
  const absRootReal = await fs.realpath(vaultRoot);
  const abs = toAbsInVault(absRootReal, relPath);
  const ensureInsideRoot = (resolved: string) => {
    const relCheck = path.relative(absRootReal, resolved);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error(`Symlink target escapes vault root: ${relPath}`);
    }
  };

  try {
    const absReal = await fs.realpath(abs);
    ensureInsideRoot(absReal);
    return absReal;
  } catch (e) {
    const errCode = (e as NodeJS.ErrnoException).code;
    if (errCode !== 'ENOENT' && errCode !== 'ENOTDIR') {
      throw e;
    }
    // Walk up ancestor directories until an existing path is found and verify its realpath is inside vault
    let cur = path.dirname(abs);
    while (true) {
      try {
        const curReal = await fs.realpath(cur);
        ensureInsideRoot(curReal);
        return abs;
      } catch (pe) {
        const parentErrCode = (pe as NodeJS.ErrnoException).code;
        if (parentErrCode !== 'ENOENT' && parentErrCode !== 'ENOTDIR') {
          throw pe;
        }
        const next = path.dirname(cur);
        if (next === cur) {
          throw new Error(`Path escapes vault root: ${relPath}`, { cause: pe });
        }
        cur = next;
      }
    }
  }
}

export function getFolder(relPath: string): string {
  const norm = normalizeRelPath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

export function getStem(relPath: string): string {
  const base = path.posix.basename(normalizeRelPath(relPath));
  if (base.toLowerCase().endsWith('.folio.yaml')) return base.slice(0, -'.folio.yaml'.length);
  if (base.toLowerCase().endsWith('.md')) return base.slice(0, -'.md'.length);
  return path.posix.parse(base).name;
}

export function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .normalize('NFC')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/[\s\u200b]+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  return cleaned.slice(0, 180) || 'Untitled';
}

export function isMarkdownPath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith('.md');
}

export function isDatabasePath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith('.folio.yaml');
}
