import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app, shell } from 'electron';
import { diff3Merge } from 'node-diff3';
import type {
  NoteDocument,
  VaultInfo,
  VaultTreeNode,
  WorkspaceSnapshot,
  WriteNoteResult,
} from '@shared/types/vault';
import type { DailyBundle, NoteSummary } from '@shared/types/index';
import { splitFrontmatter, patchFrontmatterRaw, joinFrontmatter } from '@shared/markdown/frontmatter';
import { countWords } from '@shared/text/cjk';
import { addDaysIso, getIsoWeek, parseDailyDateFromPath } from '@shared/dates';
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
} from './paths';
import { decodeTextBuffer, encodeTextBuffer } from './textCodec';
import { detectCloudProvider, getAppDataIndexPath, isConflictSiblingPair } from './cloudDetect';
import { SelfWriteRegistry } from './selfWriteRegistry';
import { atomicWriteFile, atomicWriteFileUnlocked, withPathMutex } from './atomicWrite';
import { VaultWatcher, type WatchedChange } from './watcher';
import { walkVaultFiles } from './reconcile';
import { renameVaultEntry } from './fileOps';
import { rewriteWikiLinksInContent } from './linkRewriter';
import { ensureFolioDir, loadVaultConfig, saveVaultConfig, type VaultConfig } from './vaultConfig';
import { defaultWorkspace, WorkspaceStateStore } from './workspaceState';
import { renderDailyTemplate } from './dailyNotes';
import { copySampleVaultTo } from './sampleVault';
import type { IndexClient } from '../index/IndexClient';
import type { DatabaseService } from '../db/DatabaseService';
import { queryDailyTasks } from '../index/taskQuery';
import { sha256Hex } from '../util/hash';
import { createLogger } from '../util/logger';
import { escapeSqlLike } from '../util/sql';

const log = createLogger('VaultManager');

export interface VaultEvents {
  onVaultChanged: (changes: WatchedChange[]) => void;
  onIndexUpdated: (affectedPathKeys: string[]) => void;
}

export class VaultManager {
  private vaultRoot: string | null = null;
  private vaultInfo: VaultInfo | null = null;
  private vaultConfig: VaultConfig | null = null;
  private selfWrites = new SelfWriteRegistry();
  private watcher: VaultWatcher | null = null;
  private workspaceStore: WorkspaceStateStore | null = null;
  private currentWorkspace: WorkspaceSnapshot | null = null;
  private lastSyncedBodyByKey = new Map<string, Array<{ hash: string; body: string }>>();
  private events: VaultEvents | null = null;
  private onBeforeClose: (() => void) | null = null;

  private recordSyncedBody(pathKey: string, hash: string, body: string): void {
    const normBody = body.replace(/\r\n?/g, '\n');
    const list = this.lastSyncedBodyByKey.get(pathKey) ?? [];
    const filtered = list.filter((e) => e.hash !== hash);
    filtered.push({ hash, body: normBody });
    if (filtered.length > 5) {
      filtered.splice(0, filtered.length - 5);
    }
    this.lastSyncedBodyByKey.set(pathKey, filtered);
  }

  private findSyncedBody(pathKey: string, expectedHash: string): string | null {
    const list = this.lastSyncedBodyByKey.get(pathKey);
    if (!list) return null;
    const hit = list.find((e) => e.hash === expectedHash);
    return hit ? hit.body : null;
  }

  constructor(
    private readonly index: IndexClient,
    private readonly databases: DatabaseService,
  ) {}

  setEvents(events: VaultEvents): void {
    this.events = events;
  }

  setOnBeforeClose(fn: () => void): void {
    this.onBeforeClose = fn;
  }

  async getWorkspace(): Promise<WorkspaceSnapshot> {
    if (this.currentWorkspace) return this.currentWorkspace;
    if (this.workspaceStore) {
      this.currentWorkspace = await this.workspaceStore.load();
      return this.currentWorkspace;
    }
    return defaultWorkspace();
  }

  getRoot(): string | null {
    return this.vaultRoot;
  }

  getInfo(): VaultInfo | null {
    if (!this.vaultInfo) return null;
    const counts = this.index.getCounts();
    return { ...this.vaultInfo, ...counts };
  }

  getPrivateFolders(): string[] {
    return this.vaultConfig?.privateFolders ?? [];
  }

  async createSampleVaultAt(targetDir: string): Promise<void> {
    await copySampleVaultTo(targetDir);
  }

  async openVault(rootPath: string): Promise<{ vault: VaultInfo; workspace: WorkspaceSnapshot }> {
    await this.close();

    const realRoot = await fs.realpath(rootPath);
    const stat = await fs.stat(realRoot);
    if (!stat.isDirectory()) {
      throw new Error(`Not a directory: ${rootPath}`);
    }

    await ensureFolioDir(realRoot);
    this.vaultRoot = realRoot;
    this.vaultConfig = await loadVaultConfig(realRoot);
    this.workspaceStore = new WorkspaceStateStore(realRoot);

    const vaultId = sha256Hex(realRoot.toLowerCase()).slice(0, 16);
    const cloudProvider = detectCloudProvider(realRoot);
    const useAppData = cloudProvider !== null;
    const dbPath = useAppData
      ? getAppDataIndexPath(app.getPath('userData'), vaultId)
      : path.join(realRoot, '.folio', 'index.db');

    const pointerPath = path.join(realRoot, '.folio', 'index.location');
    if (useAppData) {
      await fs.writeFile(
        pointerPath,
        JSON.stringify({ vaultId, dbPath, cloudProvider }, null, 2),
        'utf8',
      );
    } else {
      await fs.unlink(pointerPath).catch(() => undefined);
    }

    const { rebuilt } = await this.index.open(
      realRoot,
      dbPath,
      this.vaultConfig.privateFolders,
      cloudProvider,
    );
    await this.index.reconcileAll(rebuilt);

    // Re-import persisted AI threads backup if DB was rebuilt
    if (rebuilt) {
      await this.importAiThreadsBackup();
    }

    let workspace = await this.workspaceStore.load();
    if (workspace.openTabs.length === 0) {
      workspace = await this.seedInitialWorkspace();
    }
    this.currentWorkspace = workspace;

    const counts = this.index.getCounts();
    this.vaultInfo = {
      vaultId,
      name: path.basename(realRoot),
      rootPath: realRoot,
      cloudProvider,
      indexLocation: useAppData ? 'appdata' : 'in-vault',
      noteCount: counts.noteCount,
      databaseCount: counts.databaseCount,
    };

    this.watcher = new VaultWatcher(realRoot, this.selfWrites, {
      getKnownHash: (pathKey) => this.index.getKnownHash(pathKey),
      onChanges: (changes) => void this.handleWatchedChanges(changes),
    });
    this.watcher.start();

    log.info(`Opened vault "${this.vaultInfo.name}" (${counts.noteCount} notes, index=${this.vaultInfo.indexLocation})`);
    return { vault: this.vaultInfo, workspace };
  }

  private async seedInitialWorkspace(): Promise<WorkspaceSnapshot> {
    const notes = this.index.listNotes({ limit: 50 });
    const dbs = this.databases.listDatabases();
    const tabs: WorkspaceSnapshot['openTabs'] = [];
    const primary = notes.find((n) => n.relPath.includes('Local-First PKM Architecture')) ?? notes[0];
    if (primary) {
      tabs.push({ id: `tab:${primary.relPath}`, kind: 'note', targetPath: primary.relPath });
    }
    const secondary = notes.find((n) => n.relPath.includes('CRDT Merge Notes'));
    if (secondary) {
      tabs.push({ id: `tab:${secondary.relPath}`, kind: 'note', targetPath: secondary.relPath });
    }
    const roadmap = dbs.find((d) => d.name.includes('Q1 Research Roadmap')) ?? dbs[0];
    if (roadmap) {
      tabs.push({ id: `tab:db:${roadmap.relPath}`, kind: 'database', targetPath: roadmap.relPath });
    }
    const snap: WorkspaceSnapshot = {
      openTabs: tabs,
      activeTabId: tabs[0]?.id ?? null,
      leftSidebarOpen: true,
      rightInspectorOpen: true,
      activeInspectorTab: 'ai',
    };
    this.workspaceStore?.saveDebounced(snap);
    return snap;
  }

  async close(): Promise<void> {
    this.onBeforeClose?.();
    if (this.workspaceStore) {
      await this.workspaceStore.flush().catch(() => undefined);
      this.workspaceStore = null;
    }
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
    this.selfWrites.clear();
    this.lastSyncedBodyByKey.clear();
    this.currentWorkspace = null;
    await this.index.close();
    this.vaultRoot = null;
    this.vaultInfo = null;
    this.vaultConfig = null;
  }

  async saveWorkspace(snapshot: WorkspaceSnapshot): Promise<void> {
    this.currentWorkspace = snapshot;
    this.workspaceStore?.saveDebounced(snapshot);
  }

  async updatePrivateFolders(folders: string[]): Promise<void> {
    if (!this.vaultRoot || !this.vaultConfig) return;
    this.vaultConfig.privateFolders = folders;
    await saveVaultConfig(this.vaultRoot, this.vaultConfig);
    await this.index.setPrivateFolders(folders);
  }

  async getTree(): Promise<VaultTreeNode[]> {
    const root = this.requireRoot();
    const db = this.index.getReadDb();

    const readIndexEntries = () => {
      const noteRows = db
        .prepare(
          'SELECT path_key, rel_path, title, is_pinned, is_daily, has_conflict_sibling, updated_at FROM notes',
        )
        .all() as Array<{
        path_key: string;
        rel_path: string;
        title: string;
        is_pinned: number;
        is_daily: number;
        has_conflict_sibling: number;
        updated_at: string;
      }>;
      const dbRows = db
        .prepare('SELECT path_key, rel_path, name FROM databases')
        .all() as Array<{ path_key: string; rel_path: string; name: string }>;
      return { noteRows, dbRows };
    };

    // The index mirrors the file-system walk (reconcileAll indexes notes and
    // databases from the same discovery pass), so the tree is built from the
    // index instead of re-scanning the whole vault on every call.
    let { noteRows, dbRows } = readIndexEntries();
    if (noteRows.length === 0 && dbRows.length === 0) {
      // The index does not cover the vault yet — fall back to the file-system
      // walk so files that exist on disk are never missing from the tree.
      const files = await walkVaultFiles(root);
      if (files.length > 0) {
        await this.index.reconcileAll(false);
        ({ noteRows, dbRows } = readIndexEntries());
      }
      if (noteRows.length === 0 && dbRows.length === 0) return [];
    }

    const metaMap = new Map(noteRows.map((r) => [r.path_key, r]));
    const dbNameMap = new Map(dbRows.map((r) => [r.path_key, r.name]));
    const files: Array<{ relPath: string; pathKey: string; entryKind: 'note' | 'database' }> = [
      ...noteRows.map((r) => ({
        relPath: r.rel_path,
        pathKey: r.path_key,
        entryKind: 'note' as const,
      })),
      ...dbRows.map((r) => ({
        relPath: r.rel_path,
        pathKey: r.path_key,
        entryKind: 'database' as const,
      })),
    ];

    const rootChildren: VaultTreeNode[] = [];
    const folderMap = new Map<string, VaultTreeNode>();

    const ensureFolder = (folderRel: string): VaultTreeNode => {
      const key = toPathKey(folderRel);
      const existing = folderMap.get(key);
      if (existing) return existing;
      const parts = folderRel.split('/');
      const name = parts[parts.length - 1];
      const node: VaultTreeNode = {
        kind: 'folder',
        name,
        relPath: folderRel,
        pathKey: key,
        children: [],
      };
      folderMap.set(key, node);
      if (parts.length === 1) {
        rootChildren.push(node);
      } else {
        const parent = ensureFolder(parts.slice(0, -1).join('/'));
        parent.children!.push(node);
      }
      return node;
    };

    for (const f of files) {
      const parts = f.relPath.split('/');
      const targetList =
        parts.length > 1 ? ensureFolder(parts.slice(0, -1).join('/')).children! : rootChildren;

      if (f.entryKind === 'database') {
        targetList.push({
          kind: 'database',
          name: dbNameMap.get(f.pathKey) ?? getStem(f.relPath),
          relPath: f.relPath,
          pathKey: f.pathKey,
        });
      } else {
        const meta = metaMap.get(f.pathKey);
        targetList.push({
          kind: 'note',
          name: meta?.title || getStem(f.relPath),
          relPath: f.relPath,
          pathKey: f.pathKey,
          isPinned: meta?.is_pinned === 1,
          isDaily: meta?.is_daily === 1,
          hasConflictSibling: meta?.has_conflict_sibling === 1,
          updatedAt: meta?.updated_at,
        });
      }
    }

    const sortNodes = (nodes: VaultTreeNode[]) => {
      nodes.sort((a, b) => {
        if (a.kind === 'folder' && b.kind !== 'folder') return -1;
        if (a.kind !== 'folder' && b.kind === 'folder') return 1;
        if (a.isPinned && !b.isPinned) return -1;
        if (!a.isPinned && b.isPinned) return 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true });
      });
      for (const n of nodes) if (n.children) sortNodes(n.children);
    };
    sortNodes(rootChildren);
    return rootChildren;
  }

  async readNote(relPath: string): Promise<NoteDocument> {
    const root = this.requireRoot();
    const normRel = normalizeRelPath(relPath);
    const abs = await assertInsideVaultReal(root, normRel);
    const buf = await fs.readFile(abs);
    const st = await fs.stat(abs);
    const contentHash = sha256Hex(buf);
    const decoded = decodeTextBuffer(buf);
    const { data, rawFrontmatter, body } = splitFrontmatter(decoded.text);
    const stem = getStem(normRel);
    const headingMatch = /^#\s+(.+)$/m.exec(body);
    const title =
      typeof data.title === 'string' && data.title.trim()
        ? data.title.trim()
        : headingMatch?.[1]?.trim() || stem;

    let isReadOnly = false;
    try {
      await fs.access(abs, fs.constants.W_OK);
    } catch {
      isReadOnly = true;
    }

    // Check for cloud conflict sibling
    let conflictSiblingPath: string | null = null;
    const provider = this.vaultInfo?.cloudProvider ?? detectCloudProvider(root);
    try {
      const dir = path.dirname(abs);
      const entries = await fs.readdir(dir);
      const myBase = path.basename(abs);
      const myMtime = Math.floor(st.mtimeMs);
      for (const name of entries) {
        if (name === myBase) continue;
        const sibSt = await fs.stat(path.join(dir, name)).catch(() => null);
        if (!sibSt) continue;
        if (isConflictSiblingPair(name, Math.floor(sibSt.mtimeMs), myBase, myMtime, provider)) {
          const dirRel = normRel.includes('/') ? normRel.slice(0, normRel.lastIndexOf('/')) : '';
          conflictSiblingPath = dirRel ? `${dirRel}/${name}` : name;
          break;
        }
      }
    } catch {
      // ignore
    }

    const pathKey = toPathKey(normRel);
    this.recordSyncedBody(pathKey, contentHash, body);

    return {
      relPath: normRel,
      pathKey,
      title,
      frontmatter: data,
      rawFrontmatter,
      bodyMarkdown: body,
      contentHash,
      bodyHash: sha256Hex(body),
      eol: decoded.eol,
      hasBom: decoded.hasBom,
      wordCount: countWords(body),
      mtimeMs: Math.floor(st.mtimeMs),
      isReadOnly,
      conflictSiblingPath,
    };
  }

  async writeNote(relPath: string, bodyMarkdown: string, expectedBaseHash: string): Promise<WriteNoteResult> {
    const normRel = normalizeRelPath(relPath);
    const pathKey = toPathKey(normRel);
    return withPathMutex(pathKey, () => this.writeNoteUnlocked(normRel, pathKey, bodyMarkdown, expectedBaseHash));
  }

  private async writeNoteUnlocked(
    normRel: string,
    pathKey: string,
    bodyMarkdown: string,
    expectedBaseHash: string,
  ): Promise<WriteNoteResult> {
    const root = this.requireRoot();
    const abs = await assertInsideVaultReal(root, normRel);
    const normBody = bodyMarkdown.replace(/\r\n?/g, '\n');

    const diskBuf = await fs.readFile(abs);
    const diskHash = sha256Hex(diskBuf);
    const diskDecoded = decodeTextBuffer(diskBuf);
    const diskSplit = splitFrontmatter(diskDecoded.text);

    if (expectedBaseHash && diskHash !== expectedBaseHash) {
      // Attempt 3-way merge using bounded synced-body history for expectedBaseHash
      const cachedBody = this.findSyncedBody(pathKey, expectedBaseHash);
      if (cachedBody === null) {
        return {
          status: 'conflict',
          diskBodyMarkdown: diskSplit.body,
          diskFrontmatter: diskSplit.data,
          diskHash,
        };
      }
      const merged = diff3Merge(
        normBody.split('\n'),
        cachedBody.split('\n'),
        diskSplit.body.split('\n'),
      );
      const hasConflict = merged.some((h) => 'conflict' in h);
      if (hasConflict) {
        return {
          status: 'conflict',
          diskBodyMarkdown: diskSplit.body,
          diskFrontmatter: diskSplit.data,
          diskHash,
        };
      }
      const mergedBody = merged
        .flatMap((h) => ('ok' in h ? h.ok : []))
        .join('\n');
      const fullMerged = joinFrontmatter(diskSplit.rawFrontmatter, mergedBody, 'LF');
      const outBuf = encodeTextBuffer(fullMerged, {
        eol: diskDecoded.eol,
        hasBom: diskDecoded.hasBom,
        preserveTrailingNewline: diskDecoded.hasTrailingNewline,
        stripTrailingNewline: !diskDecoded.hasTrailingNewline,
      });
      const newHash = sha256Hex(outBuf);
      this.selfWrites.register(pathKey, newHash);
      await atomicWriteFileUnlocked(root, abs, outBuf);
      const st = await fs.stat(abs);
      this.recordSyncedBody(pathKey, newHash, mergedBody);
      await this.index.indexSingleFile(normRel, outBuf, st.size, Math.floor(st.mtimeMs));
      this.events?.onIndexUpdated([pathKey]);
      return {
        status: 'merged',
        contentHash: newHash,
        mtimeMs: Math.floor(st.mtimeMs),
        mergedBodyMarkdown: mergedBody,
        mergedFrontmatter: diskSplit.data,
      };
    }

    const updatedRawFm = diskSplit.rawFrontmatter
      ? patchFrontmatterRaw(diskSplit.rawFrontmatter, { updated: new Date().toISOString() }).rawFrontmatter
      : '';
    const fullText = joinFrontmatter(updatedRawFm, normBody, 'LF');
    const outBuf = encodeTextBuffer(fullText, {
      eol: diskDecoded.eol,
      hasBom: diskDecoded.hasBom,
      preserveTrailingNewline: diskDecoded.hasTrailingNewline,
      stripTrailingNewline: !diskDecoded.hasTrailingNewline,
    });
    const newHash = sha256Hex(outBuf);
    this.selfWrites.register(pathKey, newHash);
    await atomicWriteFileUnlocked(root, abs, outBuf);
    const st = await fs.stat(abs);
    this.recordSyncedBody(pathKey, newHash, normBody);
    await this.index.indexSingleFile(normRel, outBuf, st.size, Math.floor(st.mtimeMs));
    this.events?.onIndexUpdated([pathKey]);
    return { status: 'saved', contentHash: newHash, mtimeMs: Math.floor(st.mtimeMs) };
  }

  async patchFrontmatter(
    relPath: string,
    patch: Record<string, unknown>,
    deletions: string[] = [],
  ): Promise<{ contentHash: string; frontmatter: Record<string, unknown> }> {
    const normRel = normalizeRelPath(relPath);
    const pathKey = toPathKey(normRel);
    return withPathMutex(pathKey, async () => {
      const root = this.requireRoot();
      const abs = await assertInsideVaultReal(root, normRel);
      const diskBuf = await fs.readFile(abs);
      const decoded = decodeTextBuffer(diskBuf);
      const split = splitFrontmatter(decoded.text);

      const nextPatch = { ...patch, updated: new Date().toISOString() };
      const patched = patchFrontmatterRaw(split.rawFrontmatter, nextPatch, deletions);
      const fullText = joinFrontmatter(patched.rawFrontmatter, split.body, 'LF');
      const outBuf = encodeTextBuffer(fullText, {
        eol: decoded.eol,
        hasBom: decoded.hasBom,
        preserveTrailingNewline: decoded.hasTrailingNewline,
        stripTrailingNewline: !decoded.hasTrailingNewline,
      });
      const newHash = sha256Hex(outBuf);
      this.selfWrites.register(pathKey, newHash);
      await atomicWriteFileUnlocked(root, abs, outBuf);
      const st = await fs.stat(abs);
      this.recordSyncedBody(pathKey, newHash, split.body);
      await this.index.indexSingleFile(normRel, outBuf, st.size, Math.floor(st.mtimeMs));
      this.events?.onIndexUpdated([pathKey]);
      return { contentHash: newHash, frontmatter: patched.data };
    });
  }

  async toggleTask(
    relPath: string,
    blockId: string,
    itemOrdinal: number,
    checked: boolean,
  ): Promise<{ contentHash: string }> {
    const normRel = normalizeRelPath(relPath);
    const pathKey = toPathKey(normRel);
    return withPathMutex(pathKey, async () => {
      const root = this.requireRoot();
      const abs = await assertInsideVaultReal(root, normRel);
      const diskBuf = await fs.readFile(abs);
      const decoded = decodeTextBuffer(diskBuf);

      // Find exact task line via SQLite index
      const taskRow = this.index
        .getReadDb()
        .prepare('SELECT line_number FROM tasks WHERE note_path_key = ? AND block_id = ? AND item_ordinal = ?')
        .get(pathKey, blockId, itemOrdinal) as { line_number: number } | undefined;

      const split = splitFrontmatter(decoded.text);
      const fmLineCount = split.hasFrontmatter ? decoded.text.indexOf(split.body) === -1 ? 0 : decoded.text.slice(0, decoded.text.indexOf(split.body)).split('\n').length - 1 : 0;
      const lines = split.body.split('\n');
      const targetIdx = taskRow ? Math.max(0, taskRow.line_number - 1) : -1;

      const toggleLine = (idx: number): boolean => {
        if (idx < 0 || idx >= lines.length) return false;
        const line = lines[idx];
        if (/^(\s*[-*+]\s+)\[[ xX]\]/.test(line)) {
          lines[idx] = line.replace(/^(\s*[-*+]\s+)\[[ xX]\]/, `$1[${checked ? 'x' : ' '}]`);
          return true;
        }
        return false;
      };

      if (!toggleLine(targetIdx) && !toggleLine(targetIdx - fmLineCount)) {
        // Fallback: match ordinal across task lines in body
        let seen = 0;
        for (let i = 0; i < lines.length; i++) {
          if (/^\s*[-*+]\s+\[[ xX]\]/.test(lines[i])) {
            if (seen === itemOrdinal) {
              toggleLine(i);
              break;
            }
            seen++;
          }
        }
      }

      const res = await this.writeNoteUnlocked(normRel, pathKey, lines.join('\n'), sha256Hex(diskBuf));
      return { contentHash: res.status === 'conflict' ? res.diskHash : res.contentHash };
    });
  }

  async createNote(opts: {
    folder: string;
    title: string;
    initialBody?: string;
    frontmatter?: Record<string, unknown>;
    template?: 'blank' | 'meeting' | 'daily';
  }): Promise<NoteDocument> {
    const root = this.requireRoot();
    const cleanTitle = sanitizeFilename(opts.title);
    const folderClean = opts.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    let relPath = folderClean ? `${folderClean}/${cleanTitle}.md` : `${cleanTitle}.md`;
    let abs = await assertInsideVaultReal(root, relPath);

    // Ensure unique filename
    let counter = 2;
    while (await exists(abs)) {
      relPath = folderClean ? `${folderClean}/${cleanTitle} ${counter}.md` : `${cleanTitle} ${counter}.md`;
      abs = await assertInsideVaultReal(root, relPath);
      counter++;
    }

    let fullContent: string;
    if (opts.template === 'daily') {
      fullContent = await renderDailyTemplate(root, opts.title);
    } else if (opts.template === 'meeting') {
      const fm = patchFrontmatterRaw('', {
        id: randomUUID(),
        title: opts.title,
        tags: ['meeting'],
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
        ...(opts.frontmatter ?? {}),
      });
      fullContent = joinFrontmatter(
        fm.rawFrontmatter,
        `# ${opts.title}\n\n## Agenda\n\n- \n\n## Notes\n\n\n## Action Items\n\n- [ ] \n`,
      );
    } else {
      const fmData = {
        id: randomUUID(),
        title: opts.title,
        updated: new Date().toISOString(),
        ...(opts.frontmatter ?? {}),
      };
      const fm = patchFrontmatterRaw('', fmData);
      const body = opts.initialBody ?? `# ${opts.title}\n\n`;
      fullContent = joinFrontmatter(fm.rawFrontmatter, body);
    }

    const buf = encodeTextBuffer(fullContent, { eol: 'LF', hasBom: false, preserveTrailingNewline: true });
    const pathKey = toPathKey(relPath);
    this.selfWrites.register(pathKey, sha256Hex(buf));
    await atomicWriteFile(root, abs, buf, pathKey);
    const st = await fs.stat(abs);
    await this.index.indexSingleFile(relPath, buf, st.size, Math.floor(st.mtimeMs));
    this.events?.onIndexUpdated([pathKey]);
    return this.readNote(relPath);
  }

  async createFolder(relPath: string): Promise<{ relPath: string }> {
    const root = this.requireRoot();
    const norm = normalizeRelPath(relPath);
    const abs = await assertInsideVaultReal(root, norm);
    await fs.mkdir(abs, { recursive: true });
    return { relPath: norm };
  }

  async renameEntry(
    oldRelPath: string,
    newRelPath: string,
    rewriteLinks: boolean,
  ): Promise<{ newRelPath: string; rewrittenFiles: number }> {
    const root = this.requireRoot();
    const normOld = normalizeRelPath(oldRelPath);
    const normNew = normalizeRelPath(newRelPath);
    const oldKey = toPathKey(normOld);
    const newKey = toPathKey(normNew);

    // Query notes whose wiki_links actually resolved to oldKey BEFORE removing oldKey from index
    let linkingSources: Array<{ source_path_key: string; rel_path: string }> = [];
    if (rewriteLinks && isMarkdownPath(normOld) && isMarkdownPath(normNew) && this.index.isOpen()) {
      linkingSources = this.index
        .getReadDb()
        .prepare(
          `SELECT DISTINCT wl.source_path_key, n.rel_path
           FROM wiki_links wl
           JOIN notes n ON n.path_key = wl.source_path_key
           WHERE wl.resolved_path_key = ?`,
        )
        .all(oldKey) as Array<{ source_path_key: string; rel_path: string }>;
    }

    // Register self-write + unlink suppression BEFORE touching disk so chokidar never races renameEntry
    const isMd = isMarkdownPath(normOld) && isMarkdownPath(normNew);
    const isDb = isDatabasePath(normOld) && isDatabasePath(normNew);
    if (isMd || isDb) {
      this.selfWrites.registerUnlinkSuppression(oldKey);
      const oldAbs = await assertInsideVaultReal(root, normOld).catch(() => null);
      if (oldAbs) {
        const preBuf = await fs.readFile(oldAbs).catch(() => null);
        if (preBuf) {
          this.selfWrites.register(newKey, sha256Hex(preBuf));
        }
      }
    } else if (this.index.isOpen()) {
      // Folder rename: suppress unlink/add for all nested notes & databases under oldKey
      const prefix = `${oldKey}/`;
      const prefixLike = `${escapeSqlLike(prefix)}%`;
      const nestedNotes = this.index
        .getReadDb()
        .prepare("SELECT path_key, rel_path, content_hash FROM notes WHERE path_key LIKE ? ESCAPE '\\'")
        .all(prefixLike) as Array<{ path_key: string; rel_path: string; content_hash: string }>;
      const nestedDbs = this.index
        .getReadDb()
        .prepare("SELECT path_key, rel_path, content_hash FROM databases WHERE path_key LIKE ? ESCAPE '\\'")
        .all(prefixLike) as Array<{ path_key: string; rel_path: string; content_hash: string }>;
      for (const item of [...nestedNotes, ...nestedDbs]) {
        this.selfWrites.registerUnlinkSuppression(item.path_key);
        const relSuffix = item.rel_path.slice(normOld.length + 1);
        this.selfWrites.register(toPathKey(`${normNew}/${relSuffix}`), item.content_hash);
      }
    }

    await renameVaultEntry(root, normOld, normNew);

    const prevCached = this.lastSyncedBodyByKey.get(oldKey);
    if (prevCached) {
      this.lastSyncedBodyByKey.delete(oldKey);
      this.lastSyncedBodyByKey.set(newKey, prevCached);
    }

    let rewrittenFiles = 0;
    if (isMd) {
      const oldStem = getStem(normOld);
      const newStem = getStem(normNew);
      const absNew = await assertInsideVaultReal(root, normNew);
      let buf: Buffer = await fs.readFile(absNew);
      let st = await fs.stat(absNew);

      // Rename must reach the renderer even if index / link-rewrite steps fail,
      // otherwise the UI keeps showing the stale name (plan WS-B.4).
      let renameEventSent = false;
      const emitRenameEvent = () => {
        if (renameEventSent) return;
        renameEventSent = true;
        this.events?.onVaultChanged([
          {
            kind: 'rename',
            entryKind: 'note',
            oldRelPath: normOld,
            newRelPath: normNew,
            oldPathKey: oldKey,
            newPathKey: newKey,
          },
        ]);
      };

      try {
        const decodedRenamed = decodeTextBuffer(buf);
        const splitRenamed = splitFrontmatter(decodedRenamed.text);
        const fmTitle = typeof splitRenamed.data.title === 'string' ? splitRenamed.data.title.trim() : '';
        // D-1 (Option A): the filename is the source of truth. On rename, always sync
        // `frontmatter.title` to the new stem so the disk frontmatter, the index, the
        // tab label and the sidebar all agree. Comments and other custom keys are kept
        // by patchFrontmatterRaw.
        if (splitRenamed.hasFrontmatter && newStem && fmTitle !== newStem) {
          const patched = patchFrontmatterRaw(splitRenamed.rawFrontmatter, {
            title: newStem,
            updated: new Date().toISOString(),
          });
          const fullText = joinFrontmatter(patched.rawFrontmatter, splitRenamed.body, 'LF');
          buf = encodeTextBuffer(fullText, {
            eol: decodedRenamed.eol,
            hasBom: decodedRenamed.hasBom,
            preserveTrailingNewline: decodedRenamed.hasTrailingNewline,
            stripTrailingNewline: !decodedRenamed.hasTrailingNewline,
          });
          const updatedHash = sha256Hex(buf);
          this.selfWrites.register(newKey, updatedHash);
          await atomicWriteFile(root, absNew, buf, newKey);
          st = await fs.stat(absNew);
          this.recordSyncedBody(newKey, updatedHash, splitRenamed.body);
        } else {
          this.selfWrites.register(newKey, sha256Hex(buf));
        }

        await this.index.removeSingleFile(oldKey);
        await this.index.indexSingleFile(normNew, buf, st.size, Math.floor(st.mtimeMs));

        // Emit rename immediately once disk rename + index update finish, before multi-file link rewrites
        this.events?.onVaultChanged([
          {
            kind: 'rename',
            entryKind: 'note',
            oldRelPath: normOld,
            newRelPath: normNew,
            oldPathKey: oldKey,
            newPathKey: newKey,
          },
        ]);

        if (rewriteLinks && linkingSources.length > 0) {
          const oldNoExt = normOld.replace(/\.md$/i, '');
          const newNoExt = normNew.replace(/\.md$/i, '');

          for (const src of linkingSources) {
            const targetRelPath = src.source_path_key === oldKey ? normNew : src.rel_path;
            const targetPathKey = src.source_path_key === oldKey ? newKey : src.source_path_key;
            await withPathMutex(targetPathKey, async () => {
              try {
                const targetAbs = await assertInsideVaultReal(root, targetRelPath);
                const nBuf = await fs.readFile(targetAbs);
                const decoded = decodeTextBuffer(nBuf);
                const rw = rewriteWikiLinksInContent(decoded.text, oldStem, newStem, oldNoExt, newNoExt);
                if (rw.changed) {
                  const outBuf = encodeTextBuffer(rw.content, {
                    eol: decoded.eol,
                    hasBom: decoded.hasBom,
                    preserveTrailingNewline: decoded.hasTrailingNewline,
                    stripTrailingNewline: !decoded.hasTrailingNewline,
                  });
                  const outHash = sha256Hex(outBuf);
                  this.selfWrites.register(targetPathKey, outHash);
                  await atomicWriteFileUnlocked(root, targetAbs, outBuf);
                  const nSt = await fs.stat(targetAbs);
                  const newSplit = splitFrontmatter(rw.content);
                  this.recordSyncedBody(targetPathKey, outHash, newSplit.body);
                  await this.index.indexSingleFile(targetRelPath, outBuf, nSt.size, Math.floor(nSt.mtimeMs));
                  rewrittenFiles++;
                }
              } catch {
                // Skip unreadable source
              }
            });
          }
        }
        this.events?.onIndexUpdated([oldKey, newKey]);
      } catch (err) {
        log.warn('rename post-processing failed', { oldRelPath: normOld, newRelPath: normNew, err });
      } finally {
        emitRenameEvent();
      }
    } else if (isDb) {
      const absNew = toAbsInVault(root, normNew);
      const buf = await fs.readFile(absNew);
      const st = await fs.stat(absNew);
      await this.databases.removeDatabaseByPath(oldKey);
      await this.databases.indexDatabaseFile(normNew, buf, Math.floor(st.mtimeMs));
      this.events?.onVaultChanged([
        {
          kind: 'rename',
          entryKind: 'database',
          oldRelPath: normOld,
          newRelPath: normNew,
          oldPathKey: oldKey,
          newPathKey: newKey,
        },
      ]);
      this.events?.onIndexUpdated([oldKey, newKey]);
    } else {
      // Folder rename — reconcile cleanly
      await this.index.reconcileAll(false);
      this.events?.onIndexUpdated([]);
    }

    return { newRelPath: normNew, rewrittenFiles };
  }

  async trashEntry(relPath: string): Promise<void> {
    const root = this.requireRoot();
    const norm = normalizeRelPath(relPath);
    const abs = await assertInsideVaultReal(root, norm);
    const pathKey = toPathKey(norm);
    this.lastSyncedBodyByKey.delete(pathKey);
    await shell.trashItem(abs);
    if (isMarkdownPath(norm)) {
      await this.index.removeSingleFile(pathKey);
    } else if (isDatabasePath(norm)) {
      await this.databases.removeDatabaseByPath(pathKey);
    } else {
      await this.index.reconcileAll(false);
    }
    this.events?.onIndexUpdated([pathKey]);
  }

  async saveAsset(
    filename: string,
    bytes: Uint8Array,
    forNoteRelPath?: string,
  ): Promise<{ assetRelPath: string; markdownSyntax: string }> {
    const root = this.requireRoot();
    const configuredFolder = this.vaultConfig?.attachmentsFolder ?? 'Attachments';
    let folder = configuredFolder;
    if ((configuredFolder === '.' || configuredFolder === './') && forNoteRelPath) {
      folder = getFolder(forNoteRelPath);
    }
    const ext = path.extname(filename) || '.png';
    const base = sanitizeFilename(path.basename(filename, ext));
    let relPath = folder ? `${folder}/${base}${ext}` : `${base}${ext}`;
    let abs = await assertInsideVaultReal(root, relPath);
    let idx = 2;
    while (await exists(abs)) {
      relPath = folder ? `${folder}/${base}-${idx}${ext}` : `${base}-${idx}${ext}`;
      abs = await assertInsideVaultReal(root, relPath);
      idx++;
    }
    await atomicWriteFile(root, abs, Buffer.from(bytes), toPathKey(relPath));
    return { assetRelPath: relPath, markdownSyntax: `![${base}](${relPath})` };
  }

  async resolveConflict(
    relPath: string,
    resolution: 'keep_editor' | 'accept_disk' | 'save_both',
    editorBody?: string,
  ): Promise<NoteDocument> {
    const norm = normalizeRelPath(relPath);
    const pathKey = toPathKey(norm);
    return withPathMutex(pathKey, async () => {
      const current = await this.readNote(norm);
      if (resolution === 'accept_disk') {
        return current;
      }
      if (resolution === 'keep_editor' && editorBody !== undefined) {
        await this.writeNoteUnlocked(norm, pathKey, editorBody, current.contentHash);
        return this.readNote(norm);
      }
      if (resolution === 'save_both' && editorBody !== undefined) {
        const stem = getStem(norm);
        const folder = norm.includes('/') ? norm.slice(0, norm.lastIndexOf('/')) : '';
        await this.createNote({
          folder,
          title: `${stem} (Conflict Copy)`,
          initialBody: editorBody,
          frontmatter: current.frontmatter,
        });
        return current;
      }
      return current;
    });
  }

  async writeDatabaseFile(relPath: string, content: string): Promise<void> {
    const root = this.requireRoot();
    const norm = normalizeRelPath(relPath);
    const pathKey = toPathKey(norm);
    const abs = await assertInsideVaultReal(root, norm);
    const buf = Buffer.from(content, 'utf8');
    this.selfWrites.register(pathKey, sha256Hex(buf));
    await atomicWriteFile(root, abs, buf, pathKey);
    const st = await fs.stat(abs);
    await this.databases.indexDatabaseFile(norm, buf, Math.floor(st.mtimeMs));
    this.events?.onIndexUpdated([pathKey]);
  }

  async getDailyBundle(isoDate: string): Promise<DailyBundle> {
    const dailyFolder = this.vaultConfig?.dailyFolder ?? 'Daily';
    const relPath = `${dailyFolder}/${isoDate}.md`;
    let note: NoteDocument;
    try {
      note = await this.readNote(relPath);
    } catch {
      note = await this.createNote({
        folder: dailyFolder,
        title: isoDate,
        template: 'daily',
      });
    }

    const db = this.index.getReadDb();
    const syncedTasks = queryDailyTasks(db, isoDate);

    const ctx = this.index.getNoteContext(note.relPath, false);
    const linkedMap = new Map<string, NoteSummary>();
    for (const s of ctx.outbound) linkedMap.set(s.pathKey, s);
    const backlinkSummaries = this.index.getNoteSummaries(ctx.backlinks.map((b) => b.sourcePathKey));
    for (const b of ctx.backlinks) {
      const s = backlinkSummaries.get(b.sourcePathKey);
      if (s) linkedMap.set(s.pathKey, s);
    }

    // Calendar month dots for active month ± 1 adjacent month via single GROUP BY query
    const [yrStr, moStr] = isoDate.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    const prevMonthDate = new Date(Date.UTC(yr, mo - 2, 1));
    const nextMonthEndDate = new Date(Date.UTC(yr, mo + 1, 0));
    const startIso = prevMonthDate.toISOString().slice(0, 10);
    const endIso = nextMonthEndDate.toISOString().slice(0, 10);

    const dotRows = db
      .prepare(
        `SELECT n.daily_date,
                count(t.task_id) AS total,
                coalesce(sum(t.checked), 0) AS done
         FROM notes n
         LEFT JOIN tasks t ON t.note_path_key = n.path_key
         WHERE n.is_daily = 1 AND n.daily_date >= ? AND n.daily_date <= ?
         GROUP BY n.path_key, n.daily_date`,
      )
      .all(startIso, endIso) as Array<{ daily_date: string; total: number; done: number }>;

    const calendarMonthDots: Record<string, 'primary' | 'secondary' | 'tertiary'> = {};
    for (const mr of dotRows) {
      if (mr.total > 0 && mr.done === mr.total) {
        calendarMonthDots[mr.daily_date] = 'secondary';
      } else if (mr.total > 0) {
        calendarMonthDots[mr.daily_date] = 'tertiary';
      } else {
        calendarMonthDots[mr.daily_date] = 'primary';
      }
    }

    // On This Day: same MM-DD from previous years (plus fallback -365 days)
    const mmdd = isoDate.slice(5);
    const yearNow = Number(isoDate.slice(0, 4));
    const otdRows = db
      .prepare(
        `SELECT path_key, daily_date, title, excerpt FROM notes
         WHERE is_daily = 1 AND substr(daily_date, 6, 5) = ? AND daily_date < ?
         ORDER BY daily_date DESC LIMIT 3`,
      )
      .all(mmdd, isoDate) as Array<{ path_key: string; daily_date: string; title: string; excerpt: string }>;

    if (otdRows.length === 0) {
      const approx = addDaysIso(isoDate, -365);
      const fallback = db
        .prepare('SELECT path_key, daily_date, title, excerpt FROM notes WHERE is_daily = 1 AND daily_date = ?')
        .get(approx) as { path_key: string; daily_date: string; title: string; excerpt: string } | undefined;
      if (fallback) otdRows.push(fallback);
    }

    const otdSummaries = this.index.getNoteSummaries(otdRows.map((r) => r.path_key));
    const onThisDay = otdRows
      .map((r) => {
        const summary = otdSummaries.get(r.path_key);
        if (!summary) return null;
        return {
          year: Number(r.daily_date.slice(0, 4)) || yearNow - 1,
          note: summary,
          quote: r.excerpt.slice(0, 160),
        };
      })
      .filter((x): x is { year: number; note: NoteSummary; quote: string } => x !== null);

    const cached = this.index.getCachedBriefing(isoDate);
    const fp = this.index.computeBriefingFingerprint(isoDate);

    return {
      date: isoDate,
      isoWeek: getIsoWeek(isoDate),
      note,
      syncedTasks,
      todaysLinkedNotes: Array.from(linkedMap.values()),
      calendarMonthDots,
      onThisDay,
      cachedBriefing: cached
        ? {
            contentMd: cached.contentMd,
            citations: cached.citations,
            collapsed: cached.collapsed,
            isStale: cached.sourceFingerprint !== fp,
          }
        : null,
    };
  }

  async exportAiThreadsBackup(): Promise<void> {
    if (!this.vaultRoot || !this.index.isOpen()) return;
    const db = this.index.getReadDb();
    const threads = db.prepare('SELECT * FROM ai_threads').all();
    const messages = db.prepare('SELECT * FROM ai_messages').all();
    const anchors = db.prepare('SELECT * FROM spotlight_anchors').all();
    const lines = [
      ...threads.map((row) => JSON.stringify({ table: 'ai_threads', row })),
      ...messages.map((row) => JSON.stringify({ table: 'ai_messages', row })),
      ...anchors.map((row) => JSON.stringify({ table: 'spotlight_anchors', row })),
    ];
    const target = path.join(this.vaultRoot, '.folio', 'ai-threads.jsonl');
    await atomicWriteFile(this.vaultRoot, target, Buffer.from(lines.join('\n') + '\n', 'utf8'), 'folio:ai-backup');
  }

  private async importAiThreadsBackup(): Promise<void> {
    if (!this.vaultRoot || !this.index.isOpen()) return;
    const target = path.join(this.vaultRoot, '.folio', 'ai-threads.jsonl');
    try {
      const raw = await fs.readFile(target, 'utf8');
      const entries: Array<{
        table: 'ai_threads' | 'ai_messages' | 'spotlight_anchors';
        row: Record<string, unknown>;
      }> = [];
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        const entry = JSON.parse(line) as {
          table: 'ai_threads' | 'ai_messages' | 'spotlight_anchors';
          row: Record<string, unknown>;
        };
        if (
          entry &&
          (entry.table === 'ai_threads' || entry.table === 'ai_messages' || entry.table === 'spotlight_anchors') &&
          entry.row &&
          typeof entry.row === 'object'
        ) {
          entries.push(entry);
        }
      }
      await this.index.importAiThreadsBackup(entries);
    } catch {
      // No backup file yet
    }
  }

  private async handleWatchedChanges(changes: WatchedChange[]): Promise<void> {
    if (!this.vaultRoot || !this.index.isOpen()) return;
    const affected: string[] = [];

    for (const c of changes) {
      if (c.kind === 'unlink') {
        this.lastSyncedBodyByKey.delete(c.pathKey);
        if (c.entryKind === 'note') await this.index.removeSingleFile(c.pathKey);
        else await this.databases.removeDatabaseByPath(c.pathKey);
        affected.push(c.pathKey);
      } else if (c.kind === 'rename') {
        const prevCached = this.lastSyncedBodyByKey.get(c.oldPathKey);
        if (prevCached) {
          this.lastSyncedBodyByKey.delete(c.oldPathKey);
          this.lastSyncedBodyByKey.set(c.newPathKey, prevCached);
        }
        const abs = toAbsInVault(this.vaultRoot, c.newRelPath);
        try {
          const buf = await fs.readFile(abs);
          const st = await fs.stat(abs);
          if (c.entryKind === 'note') {
            await this.index.removeSingleFile(c.oldPathKey);
            await this.index.indexSingleFile(c.newRelPath, buf, st.size, Math.floor(st.mtimeMs));
          } else {
            await this.databases.removeDatabaseByPath(c.oldPathKey);
            await this.databases.indexDatabaseFile(c.newRelPath, buf, Math.floor(st.mtimeMs));
          }
          affected.push(c.oldPathKey, c.newPathKey);
        } catch {
          // ignore
        }
      } else {
        const abs = toAbsInVault(this.vaultRoot, c.relPath);
        try {
          const buf = await fs.readFile(abs);
          const st = await fs.stat(abs);
          if (c.entryKind === 'note') {
            await this.index.indexSingleFile(c.relPath, buf, st.size, Math.floor(st.mtimeMs));
          } else {
            await this.databases.indexDatabaseFile(c.relPath, buf, Math.floor(st.mtimeMs));
          }
          affected.push(c.pathKey);
        } catch {
          // ignore
        }
      }
    }

    this.events?.onVaultChanged(changes);
    this.events?.onIndexUpdated(affected);
  }

  private requireRoot(): string {
    if (!this.vaultRoot) throw new Error('Vault not open');
    return this.vaultRoot;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function isDailyNotePath(relPath: string): boolean {
  return parseDailyDateFromPath(relPath) !== null;
}
