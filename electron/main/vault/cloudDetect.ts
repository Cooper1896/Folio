import os from 'node:os';
import path from 'node:path';
import type { CloudProvider } from '@shared/types/vault';

export function detectCloudProvider(vaultRoot: string): CloudProvider | null {
  const normalized = vaultRoot.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/onedrive') || normalized.includes('onedrive -')) {
    return 'onedrive';
  }
  if (
    normalized.includes('/library/mobile documents/com~apple~clouddocs') ||
    normalized.includes('/icloud drive/')
  ) {
    return 'icloud';
  }
  if (normalized.includes('/dropbox/') || normalized.endsWith('/dropbox')) {
    return 'dropbox';
  }
  if (
    normalized.includes('/google drive/') ||
    normalized.includes('/my drive/') ||
    normalized.includes('googledrive')
  ) {
    return 'gdrive';
  }
  return null;
}

export const ICLOUD_CONFLICT_MTIME_WINDOW_MS = 60_000;

export function detectConflictCanonicalStem(
  filename: string,
  cloudProvider: CloudProvider | null = null,
): { canonical: string; kind: 'onedrive' | 'dropbox' | 'icloud' } | null {
  const host = os.hostname().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // OneDrive: `Note-HOSTNAME.md`
  const oneDriveRe = new RegExp(`^(.+)-${host}\\.md$`, 'i');
  const odMatch = oneDriveRe.exec(filename);
  if (odMatch) return { canonical: `${odMatch[1]}.md`, kind: 'onedrive' };

  // Dropbox: `Note (User's conflicted copy 2026-12-20).md`
  const dbxMatch = /^(.+)\s\([^)]*conflicted copy \d{4}-\d{2}-\d{2}[^)]*\)\.md$/i.exec(filename);
  if (dbxMatch) return { canonical: `${dbxMatch[1]}.md`, kind: 'dropbox' };

  // iCloud: `Note 2.md` — only when vault is inside iCloud (callers also verify sibling mtime proximity)
  if (cloudProvider === 'icloud') {
    const icMatch = /^(.+)\s2\.md$/i.exec(filename);
    if (icMatch) return { canonical: `${icMatch[1]}.md`, kind: 'icloud' };
  }

  return null;
}

export function isConflictSiblingPair(
  siblingFilename: string,
  siblingMtimeMs: number,
  canonicalFilename: string,
  canonicalMtimeMs: number,
  cloudProvider: CloudProvider | null,
): boolean {
  const detected = detectConflictCanonicalStem(siblingFilename, cloudProvider);
  if (!detected) return false;
  if (detected.canonical.toLowerCase() !== canonicalFilename.toLowerCase()) return false;
  if (detected.kind === 'icloud') {
    return Math.abs(siblingMtimeMs - canonicalMtimeMs) <= ICLOUD_CONFLICT_MTIME_WINDOW_MS;
  }
  return true;
}

export function getAppDataIndexPath(userDataPath: string, vaultId: string): string {
  return path.join(userDataPath, 'indexes', vaultId, 'index.db');
}
