export type CloudProvider = 'onedrive' | 'icloud' | 'dropbox' | 'gdrive';

export interface VaultInfo {
  vaultId: string;
  name: string;
  rootPath: string;
  cloudProvider: CloudProvider | null;
  indexLocation: 'in-vault' | 'appdata';
  noteCount: number;
  databaseCount: number;
}

export interface VaultTreeNode {
  kind: 'folder' | 'note' | 'database';
  name: string;
  relPath: string;
  pathKey: string;
  isPinned?: boolean;
  isDaily?: boolean;
  hasConflictSibling?: boolean;
  updatedAt?: string;
  children?: VaultTreeNode[];
}

export interface NoteDocument {
  relPath: string;
  pathKey: string;
  title: string;
  frontmatter: Record<string, unknown>;
  rawFrontmatter: string;
  bodyMarkdown: string;
  contentHash: string;
  bodyHash: string;
  eol: 'LF' | 'CRLF';
  hasBom: boolean;
  wordCount: number;
  mtimeMs: number;
  isReadOnly: boolean;
  conflictSiblingPath: string | null;
}

export type WriteNoteResult =
  | { status: 'saved'; contentHash: string; mtimeMs: number; rewrittenLinks?: number }
  | {
      status: 'merged';
      contentHash: string;
      mtimeMs: number;
      mergedBodyMarkdown: string;
      mergedFrontmatter: Record<string, unknown>;
    }
  | {
      status: 'conflict';
      diskBodyMarkdown: string;
      diskFrontmatter: Record<string, unknown>;
      diskHash: string;
    };

export interface WorkspaceTabSnapshot {
  id: string;
  kind: 'note' | 'daily' | 'graph' | 'database' | 'spotlight' | 'split';
  targetPath?: string;
  secondaryPath?: string;
  dailyDate?: string;
  isPinned?: boolean;
}

export interface WorkspaceSnapshot {
  openTabs: WorkspaceTabSnapshot[];
  activeTabId: string | null;
  leftSidebarOpen: boolean;
  rightInspectorOpen: boolean;
  activeInspectorTab: 'ai' | 'graph' | 'links' | 'outline';
}
