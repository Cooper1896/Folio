import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import type {
  NoteDocument,
  VaultInfo,
  VaultTreeNode,
  WorkspaceSnapshot,
} from '@shared/types/vault';
import type {
  DailyBundle,
  GraphSnapshot,
  NoteContextPayload,
  SearchHit,
} from '@shared/types/index';
import type {
  AIProviderId,
  AIScopeKind,
  AIStatus,
  AIThread,
  Citation,
  InlineEditAction,
  SpotlightPayload,
  TextQuoteAnchor,
} from '@shared/types/ai';
import type {
  AutoOrganizeProposal,
  DatabasePayload,
  DbFilterRule,
  DbSortRule,
} from '@shared/types/db';
import type { AppSettings, ProviderConfig } from '@shared/types/settings';
import type { FolioError } from '@shared/types/result';
import { MOUNTED_EDITOR_LRU_CAP } from '@shared/constants';
import { todayIso } from '@shared/dates';
import { getApi, unwrap } from '@renderer/lib/api';

export interface WorkspaceTab {
  id: string;
  kind: 'note' | 'daily' | 'graph' | 'database' | 'spotlight' | 'split';
  title: string;
  targetPath?: string;
  secondaryPath?: string;
  dailyDate?: string;
  isPreview?: boolean;
  isPinned?: boolean;
}

export interface OpenDocState {
  doc: NoteDocument;
  liveBodyMarkdown: string;
  liveWordCount: number;
  isDirty: boolean;
  saveState: 'saved' | 'saving' | 'merged' | 'conflict' | 'error';
  conflictDisk: { bodyMarkdown: string; frontmatter: Record<string, unknown>; diskHash: string } | null;
  context: NoteContextPayload | null;
  scrollTop: number;
  focusBlockId?: string;
}

export interface StreamState {
  text: string;
  citations: Citation[];
  active: boolean;
  error?: FolioError;
}

export interface FolioState {
  // Vault
  vault: VaultInfo | null;
  vaultVersion: number;
  tree: VaultTreeNode[];
  expandedFolders: Record<string, boolean>;
  tags: Array<{ tag: string; count: number }>;
  activeTagFilter: string | null;
  indexProgress: { phase: 'scanning' | 'indexing' | 'embedding' | 'idle'; completed: number; total: number };

  // Tabs & Nav
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  navBackStack: string[];
  navForwardStack: string[];

  // Documents
  docsByPath: Record<string, OpenDocState>;
  mountedEditorLru: string[];
  focusBlockToken: number;

  // Layout
  leftSidebarOpen: boolean;
  rightInspectorOpen: boolean;
  activeInspectorTab: 'ai' | 'graph' | 'links' | 'outline';
  focusMode: boolean;
  splitSyncScroll: boolean;
  settingsModal: { open: boolean; section: 'ai-engine' | 'appearance' | 'sync' | 'shortcuts' };

  // AI & Streams
  aiStatus: AIStatus;
  threadsById: Record<string, AIThread>;
  activeThreadByKey: Record<string, string>;
  streamsById: Record<string, StreamState>;
  streamMetaById: Record<string, { threadId?: string; messageId?: string }>;
  activeScopes: AIScopeKind[];
  inlineEdit: {
    active: boolean;
    noteRelPath: string | null;
    pmFrom: number;
    pmTo: number;
    originalText: string;
    streamId: string | null;
  };
  pendingInlineAiTrigger: number;
  consumedInlineAiTrigger: number;
  pendingInspectorFocusToken: number;
  aiInspectorTabId: string | null;

  // Spotlight
  spotlight: {
    noteRelPath: string | null;
    threadId: string | null;
    anchorId: string | null;
    anchor: SpotlightPayload | null;
    paragraphBadge: string | null;
    resolutionStatus: 'resolved' | 'fuzzy' | 'stale' | 'idle';
    previewDiff: boolean;
  };
  pendingSpotlightApply: { token: number; noteRelPath: string; replacement: string } | null;

  // Databases
  databasesByPath: Record<string, DatabasePayload>;
  activeViewIdByDb: Record<string, string>;
  runtimeFiltersByDb: Record<string, DbFilterRule[]>;
  runtimeSortsByDb: Record<string, DbSortRule[]>;
  autofillJobs: Record<string, { completed: number; total: number; runningCells: Record<string, boolean> }>;
  organizeModal: {
    open: boolean;
    dbId: string | null;
    loading: boolean;
    proposals: AutoOrganizeProposal[];
  };

  // Palette
  palette: {
    isOpen: boolean;
    query: string;
    filter: 'ask_ai' | 'notes' | 'commands' | 'databases';
    selectedIndex: number;
    querySeq: number;
    searchHits: SearchHit[];
    previewNote: NoteDocument | null;
    instantStreamId: string | null;
    instantSources: Citation[];
  };

  // Graph
  graph: {
    snapshot: GraphSnapshot;
    query: string;
    selectedTags: string[];
    includeSemantic: boolean;
    includeOrphans: boolean;
    repelForce: number;
    nodeScale: number;
    selectedNodePathKey: string | null;
  };

  // Daily
  daily: {
    activeDate: string;
    bundle: DailyBundle | null;
    briefingStreamId: string | null;
  };

  // Settings
  settings: AppSettings | null;
  appInfo: { version: string; platform: 'win32' | 'darwin' | 'linux'; arch: string } | null;

  // Actions
  bootstrap(): Promise<void>;
  openVault(rootPath: string): Promise<void>;
  pickAndOpenVault(createSample?: boolean): Promise<void>;
  refreshTreeAndTags(): Promise<void>;
  toggleFolder(relPath: string): void;
  setActiveTagFilter(tag: string | null): void;

  openNoteTab(relPath: string, opts?: { inNewTab?: boolean; focusBlockId?: string }): Promise<void>;
  openViewTab(
    kind: 'daily' | 'graph' | 'database' | 'spotlight' | 'split',
    params?: { targetPath?: string; secondaryPath?: string; dailyDate?: string; title?: string },
  ): Promise<void>;
  activateTab(tabId: string): void;
  closeTab(tabId: string): Promise<void>;
  reorderTabs(activeId: string, overId: string): void;
  navigateHistory(dir: 'back' | 'forward'): void;
  persistWorkspace(): void;

  loadDocument(relPath: string): Promise<NoteDocument | null>;
  refreshNoteContext(relPath: string): Promise<void>;
  markDirty(relPath: string, liveMarkdown: string, wordCount: number): void;
  setDocScrollTop(relPath: string, scrollTop: number): void;
  focusNoteBlock(relPath: string, blockId: string): void;
  flushSave(relPath: string): Promise<void>;
  flushAllDirty(): Promise<void>;
  patchProperty(relPath: string, key: string, value: unknown): Promise<void>;
  resolveNoteConflict(relPath: string, resolution: 'keep_editor' | 'accept_disk' | 'save_both'): Promise<void>;
  createAndOpenNote(folder?: string, title?: string): Promise<void>;

  toggleLeftSidebar(): void;
  toggleRightInspector(tab?: 'ai' | 'graph' | 'links' | 'outline'): void;
  setInspectorTab(tab: 'ai' | 'graph' | 'links' | 'outline'): void;
  setFocusMode(enabled: boolean): void;
  toggleSplitSyncScroll(): void;
  setSplitSecondaryPath(tabId: string, secondaryPath: string): Promise<void>;
  openSettings(section?: 'ai-engine' | 'appearance' | 'sync' | 'shortcuts'): void;
  closeSettings(): void;
  swapSplitPanes(tabId: string): void;

  refreshAIStatus(): Promise<void>;
  toggleScope(scope: AIScopeKind): void;
  ensureThread(kind: AIThread['kind'], noteRelPath?: string, secondaryRelPath?: string, anchor?: TextQuoteAnchor): Promise<AIThread>;
  sendThreadMessage(threadId: string, prompt: string, noteRelPath?: string, secondaryRelPath?: string, activeAnchor?: TextQuoteAnchor): Promise<void>;
  startInlineEdit(opts: { relPath: string; pmFrom: number; pmTo: number; action: InlineEditAction; selectionMarkdown: string; surroundingContext: string; customInstruction?: string }): Promise<void>;
  clearInlineEdit(): void;
  cancelStream(streamId: string): Promise<void>;
  requestContextualAI(): void;
  consumeInlineAiTrigger(): void;

  activateSpotlightFromCaret(noteRelPath: string, anchor: TextQuoteAnchor, paraNumber: number): Promise<void>;
  hydrateSpotlightFromThread(relPath: string, thread: AIThread): void;
  setSpotlightFromAI(noteRelPath: string, anchorId: string, spotlight: SpotlightPayload): void;
  setSpotlightPreviewDiff(enabled: boolean): void;
  setSpotlightResolution(status: 'resolved' | 'fuzzy' | 'stale' | 'idle'): void;
  requestApplySpotlightReplacement(noteRelPath: string, replacement: string): void;
  clearPendingSpotlightApply(): void;
  dismissSpotlight(state?: 'applied' | 'noted' | 'dismissed'): Promise<void>;

  loadDatabase(relPath: string): Promise<void>;
  setDatabaseView(relPath: string, viewId: string): void;
  setDatabaseFilters(relPath: string, filters: DbFilterRule[]): Promise<void>;
  setDatabaseSorts(relPath: string, sorts: DbSortRule[]): Promise<void>;
  updateDatabaseCell(dbId: string, relPath: string, noteRelPath: string, columnId: string, value: unknown): Promise<void>;
  createDatabaseEntry(dbId: string, relPath: string, title: string, initialCells?: Record<string, unknown>): Promise<void>;
  runDatabaseAutofill(dbId: string, columnId: string, onlyStale?: boolean): Promise<void>;
  openAutoOrganize(dbId: string): Promise<void>;
  applyAutoOrganize(dbId: string, relPath: string, accepted: Array<{ noteRelPath: string; patch: Record<string, unknown> }>): Promise<void>;
  closeAutoOrganize(): void;

  openPalette(filter?: 'ask_ai' | 'notes' | 'commands' | 'databases', query?: string): void;
  closePalette(): void;
  setPaletteFilter(filter: 'ask_ai' | 'notes' | 'commands' | 'databases'): void;
  setPaletteQuery(query: string): Promise<void>;
  setPaletteSelectedIndex(idx: number): void;
  runAskVaultInstant(query: string): Promise<void>;

  loadGlobalGraph(): Promise<void>;
  updateGraphFilter(patch: Partial<Pick<FolioState['graph'], 'query' | 'selectedTags' | 'includeSemantic' | 'includeOrphans' | 'repelForce' | 'nodeScale' | 'selectedNodePathKey'>>): void;

  loadDailyBundle(date?: string): Promise<void>;
  toggleDailyTask(noteRelPath: string, blockId: string, itemOrdinal: number, checked: boolean): Promise<void>;
  generateDailyBriefing(force?: boolean): Promise<void>;
  toggleBriefingCollapsed(): Promise<void>;

  updateSettings(patch: Partial<Omit<AppSettings, 'providers' | 'recentVaults'>>): Promise<void>;
  updateProvider(id: AIProviderId, config: Partial<Omit<ProviderConfig, 'id' | 'hasApiKey'>>, apiKey?: string | null): Promise<void>;
}

export function titleFromPath(relPath: string): string {
  const base = relPath.split('/').pop() ?? relPath;
  return base.replace(/\.folio\.yaml$/i, '').replace(/\.md$/i, '');
}

const DEFAULT_AI_STATUS: AIStatus = {
  online: true,
  chatConfigured: false,
  chatReachable: false,
  activeChatProvider: null,
  activeChatModel: null,
  embeddingMode: 'bm25-only',
  activeEmbedModel: null,
  embeddedNotes: 0,
  totalNotes: 0,
  restrictToLocalScope: true,
};

function applyAppearanceTokens(settings: AppSettings | null): void {
  if (!settings) return;
  document.documentElement.style.setProperty('--editor-font-size', `${settings.appearance.fontSizePx}px`);
  document.documentElement.style.setProperty('--editor-max-width', `${settings.appearance.readingWidthPx}px`);
}

function hydrateTabsFromSnapshot(snap: WorkspaceSnapshot): WorkspaceTab[] {
  return snap.openTabs.map((t) => ({
    id: t.id,
    kind: t.kind,
    title:
      t.kind === 'graph'
        ? 'Global Knowledge Graph'
        : t.kind === 'daily'
          ? t.dailyDate ?? todayIso()
          : t.targetPath
            ? titleFromPath(t.targetPath)
            : 'Untitled',
    targetPath: t.targetPath,
    secondaryPath: t.secondaryPath,
    dailyDate: t.dailyDate,
    isPinned: t.isPinned,
  }));
}

export const useFolioStore = create<FolioState>()(
  subscribeWithSelector(
    immer((set, get) => ({
      vault: null,
      vaultVersion: 0,
      tree: [],
      expandedFolders: { '01 Architecture': true, '02 Literature': true, '03 Roadmap': true, Daily: false, Databases: true },
      tags: [],
      activeTagFilter: null,
      indexProgress: { phase: 'idle', completed: 0, total: 0 },

      tabs: [],
      activeTabId: null,
      navBackStack: [],
      navForwardStack: [],

      docsByPath: {},
      mountedEditorLru: [],
      focusBlockToken: 0,

      leftSidebarOpen: true,
      rightInspectorOpen: true,
      activeInspectorTab: 'ai',
      focusMode: false,
      splitSyncScroll: true,
      settingsModal: { open: false, section: 'ai-engine' },

      aiStatus: DEFAULT_AI_STATUS,
      threadsById: {},
      activeThreadByKey: {},
      streamsById: {},
      streamMetaById: {},
      activeScopes: ['current', 'linked'],
      inlineEdit: { active: false, noteRelPath: null, pmFrom: 0, pmTo: 0, originalText: '', streamId: null },
      pendingInlineAiTrigger: 0,
      consumedInlineAiTrigger: 0,
      pendingInspectorFocusToken: 0,
      aiInspectorTabId: null,

      spotlight: {
        noteRelPath: null,
        threadId: null,
        anchorId: null,
        anchor: null,
        paragraphBadge: null,
        resolutionStatus: 'idle',
        previewDiff: false,
      },
      pendingSpotlightApply: null,

      databasesByPath: {},
      activeViewIdByDb: {},
      runtimeFiltersByDb: {},
      runtimeSortsByDb: {},
      autofillJobs: {},
      organizeModal: { open: false, dbId: null, loading: false, proposals: [] },

      palette: {
        isOpen: false,
        query: '',
        filter: 'ask_ai',
        selectedIndex: 0,
        querySeq: 0,
        searchHits: [],
        previewNote: null,
        instantStreamId: null,
        instantSources: [],
      },

      graph: {
        snapshot: { nodes: [], edges: [] },
        query: '',
        selectedTags: [],
        includeSemantic: true,
        includeOrphans: true,
        repelForce: 68,
        nodeScale: 1.2,
        selectedNodePathKey: null,
      },

      daily: {
        activeDate: todayIso(),
        bundle: null,
        briefingStreamId: null,
      },

      settings: null,
      appInfo: null,

      async bootstrap() {
        const api = getApi();
        const [settingsRes, infoRes, aiRes] = await Promise.all([
          api.settings.get(),
          api.app.getInfo(),
          api.ai.getStatus(),
        ]);
        const settings = settingsRes.ok ? settingsRes.data : null;
        applyAppearanceTokens(settings);
        set((s) => {
          s.settings = settings;
          s.appInfo = infoRes.ok ? infoRes.data : null;
          if (aiRes.ok) s.aiStatus = aiRes.data;
        });

        // Auto-reopen last vault if CLI arg opened one or most recent vault exists
        const cur = await api.vault.getCurrent();
        if (cur.ok && cur.data) {
          await get().openVault(cur.data.vault.rootPath);
        } else if (settings?.recentVaults[0]) {
          try {
            await get().openVault(settings.recentVaults[0].rootPath);
          } catch {
            // Stay on Welcome screen if folder moved
          }
        }
      },

      async openVault(rootPath) {
        const api = getApi();
        const opened = unwrap(await api.vault.open({ rootPath }));
        const hydratedTabs = hydrateTabsFromSnapshot(opened.workspace);
        set((s) => {
          s.vault = opened.vault;
          s.vaultVersion += 1;
          s.tabs = hydratedTabs;
          s.activeTabId = opened.workspace.activeTabId ?? hydratedTabs[0]?.id ?? null;
          s.navBackStack = [];
          s.navForwardStack = [];
          s.leftSidebarOpen = opened.workspace.leftSidebarOpen;
          s.rightInspectorOpen = opened.workspace.rightInspectorOpen;
          s.activeInspectorTab = opened.workspace.activeInspectorTab;
          s.docsByPath = {};
          s.mountedEditorLru = [];
          s.activeTagFilter = null;
          s.threadsById = {};
          s.activeThreadByKey = {};
          s.streamsById = {};
          s.streamMetaById = {};
          s.databasesByPath = {};
          s.activeViewIdByDb = {};
          s.runtimeFiltersByDb = {};
          s.runtimeSortsByDb = {};
          s.inlineEdit = { active: false, noteRelPath: null, pmFrom: 0, pmTo: 0, originalText: '', streamId: null };
          s.spotlight = {
            noteRelPath: null,
            threadId: null,
            anchorId: null,
            anchor: null,
            paragraphBadge: null,
            resolutionStatus: 'idle',
            previewDiff: false,
          };
        });
        await get().refreshTreeAndTags();
        await get().refreshAIStatus();

        const activeTab = get().tabs.find((t) => t.id === get().activeTabId);
        if (activeTab?.kind === 'note' && activeTab.targetPath) {
          await get().loadDocument(activeTab.targetPath);
        } else if (activeTab?.kind === 'database' && activeTab.targetPath) {
          await get().loadDatabase(activeTab.targetPath);
        } else if (activeTab?.kind === 'graph') {
          await get().loadGlobalGraph();
        } else if (activeTab?.kind === 'daily') {
          await get().loadDailyBundle(activeTab.dailyDate);
        } else if (activeTab?.kind === 'spotlight' && activeTab.targetPath) {
          await get().loadDocument(activeTab.targetPath);
          const thread = await get().ensureThread('spotlight', activeTab.targetPath);
          get().hydrateSpotlightFromThread(activeTab.targetPath, thread);
        } else if (activeTab?.kind === 'split') {
          if (activeTab.targetPath) await get().loadDocument(activeTab.targetPath);
          if (activeTab.secondaryPath) await get().loadDocument(activeTab.secondaryPath);
        }
      },

      async pickAndOpenVault(createSample = false) {
        const res = unwrap(await getApi().vault.pickAndOpen({ createSample }));
        if (!res) return;
        const hydratedTabs = hydrateTabsFromSnapshot(res.workspace);
        set((s) => {
          s.vault = res.vault;
          s.vaultVersion += 1;
          s.tabs = hydratedTabs;
          s.activeTabId = res.workspace.activeTabId ?? hydratedTabs[0]?.id ?? null;
          s.navBackStack = [];
          s.navForwardStack = [];
          s.leftSidebarOpen = res.workspace.leftSidebarOpen;
          s.rightInspectorOpen = res.workspace.rightInspectorOpen;
          s.activeInspectorTab = res.workspace.activeInspectorTab;
          s.docsByPath = {};
          s.mountedEditorLru = [];
          s.activeTagFilter = null;
          s.threadsById = {};
          s.activeThreadByKey = {};
          s.streamsById = {};
          s.streamMetaById = {};
          s.databasesByPath = {};
          s.activeViewIdByDb = {};
          s.runtimeFiltersByDb = {};
          s.runtimeSortsByDb = {};
          s.inlineEdit = { active: false, noteRelPath: null, pmFrom: 0, pmTo: 0, originalText: '', streamId: null };
          s.spotlight = {
            noteRelPath: null,
            threadId: null,
            anchorId: null,
            anchor: null,
            paragraphBadge: null,
            resolutionStatus: 'idle',
            previewDiff: false,
          };
        });
        await get().refreshTreeAndTags();
        await get().refreshAIStatus();
        const activeTab = get().tabs.find((t) => t.id === get().activeTabId);
        if (activeTab?.kind === 'note' && activeTab.targetPath) {
          await get().loadDocument(activeTab.targetPath);
        } else if (activeTab?.kind === 'database' && activeTab.targetPath) {
          await get().loadDatabase(activeTab.targetPath);
        } else if (activeTab?.kind === 'graph') {
          await get().loadGlobalGraph();
        } else if (activeTab?.kind === 'daily') {
          await get().loadDailyBundle(activeTab.dailyDate);
        } else if (activeTab?.kind === 'spotlight' && activeTab.targetPath) {
          await get().loadDocument(activeTab.targetPath);
          const thread = await get().ensureThread('spotlight', activeTab.targetPath);
          get().hydrateSpotlightFromThread(activeTab.targetPath, thread);
        } else if (activeTab?.kind === 'split') {
          if (activeTab.targetPath) await get().loadDocument(activeTab.targetPath);
          if (activeTab.secondaryPath) await get().loadDocument(activeTab.secondaryPath);
        }
      },

      async refreshTreeAndTags() {
        const api = getApi();
        const [treeRes, tagsRes] = await Promise.all([api.vault.getTree(), api.index.listTags()]);
        if (!treeRes.ok) {
          console.warn('[folio] vault:getTree failed:', treeRes.error.code, treeRes.error.message);
        }
        if (!tagsRes.ok) {
          console.warn('[folio] index:listTags failed:', tagsRes.error.code, tagsRes.error.message);
        }
        set((s) => {
          if (treeRes.ok) s.tree = treeRes.data;
          if (tagsRes.ok) s.tags = tagsRes.data;
        });
      },

      toggleFolder(relPath) {
        set((s) => {
          s.expandedFolders[relPath] = !(s.expandedFolders[relPath] ?? true);
        });
      },

      setActiveTagFilter(tag) {
        set((s) => {
          s.activeTagFilter = s.activeTagFilter === tag ? null : tag;
        });
      },

      async openNoteTab(relPath, opts) {
        const existing = get().tabs.find((t) => t.kind === 'note' && t.targetPath === relPath);
        if (existing) {
          get().activateTab(existing.id);
        } else {
          const tabId = `tab:${relPath}`;
          set((s) => {
            if (s.activeTabId) s.navBackStack.push(s.activeTabId);
            s.navForwardStack = [];
            s.tabs.push({ id: tabId, kind: 'note', title: titleFromPath(relPath), targetPath: relPath });
            if (!opts?.inNewTab || !s.activeTabId) {
              s.activeTabId = tabId;
              s.mountedEditorLru = [relPath, ...s.mountedEditorLru.filter((p) => p !== relPath)].slice(
                0,
                MOUNTED_EDITOR_LRU_CAP,
              );
            }
          });
          get().persistWorkspace();
        }
        const doc = await get().loadDocument(relPath);
        if (doc && opts?.focusBlockId) {
          set((s) => {
            if (s.docsByPath[relPath]) {
              s.docsByPath[relPath].focusBlockId = opts.focusBlockId;
              s.focusBlockToken += 1;
            }
          });
        }
      },

      async openViewTab(kind, params) {
        const id =
          kind === 'graph'
            ? 'tab:view:graph'
            : kind === 'daily'
              ? `tab:daily:${params?.dailyDate ?? todayIso()}`
              : kind === 'database'
                ? `tab:db:${params?.targetPath ?? ''}`
                : kind === 'spotlight'
                  ? `tab:spotlight:${params?.targetPath ?? ''}`
                  : `tab:split:${params?.targetPath ?? ''}:${params?.secondaryPath ?? ''}`;

        const title =
          params?.title ??
          (kind === 'graph'
            ? 'Global Knowledge Graph'
            : kind === 'daily'
              ? params?.dailyDate ?? todayIso()
              : kind === 'spotlight'
                ? 'AI Sentence Spotlight'
                : kind === 'split'
                  ? 'Split Focus Mode'
                  : params?.targetPath
                    ? titleFromPath(params.targetPath)
                    : kind);

        set((s) => {
          const existing = s.tabs.find((t) => t.id === id);
          if (!existing) {
            s.tabs.push({
              id,
              kind,
              title,
              targetPath: params?.targetPath,
              secondaryPath: params?.secondaryPath,
              dailyDate: kind === 'daily' ? (params?.dailyDate ?? todayIso()) : params?.dailyDate,
            });
          }
          if (s.activeTabId && s.activeTabId !== id) {
            s.navBackStack.push(s.activeTabId);
            s.navForwardStack = [];
          }
          s.activeTabId = id;
          if (s.aiInspectorTabId && s.aiInspectorTabId !== id) s.aiInspectorTabId = null;
        });
        get().persistWorkspace();

        if (kind === 'database' && params?.targetPath) await get().loadDatabase(params.targetPath);
        if (kind === 'graph') await get().loadGlobalGraph();
        if (kind === 'daily') await get().loadDailyBundle(params?.dailyDate ?? todayIso());
        if (kind === 'spotlight' && params?.targetPath) {
          await get().loadDocument(params.targetPath);
          const thread = await get().ensureThread('spotlight', params.targetPath);
          get().hydrateSpotlightFromThread(params.targetPath, thread);
        }
        if (kind === 'split') {
          if (params?.targetPath) await get().loadDocument(params.targetPath);
          if (params?.secondaryPath) await get().loadDocument(params.secondaryPath);
        }
      },

      activateTab(tabId) {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        set((s) => {
          if (s.activeTabId && s.activeTabId !== tabId) {
            s.navBackStack.push(s.activeTabId);
            s.navForwardStack = [];
          }
          s.activeTabId = tabId;
          if (s.aiInspectorTabId && s.aiInspectorTabId !== tabId) s.aiInspectorTabId = null;
          if (tab.kind === 'note' && tab.targetPath) {
            s.mountedEditorLru = [tab.targetPath, ...s.mountedEditorLru.filter((p) => p !== tab.targetPath)].slice(
              0,
              MOUNTED_EDITOR_LRU_CAP,
            );
          }
        });
        get().persistWorkspace();
        if (tab.kind === 'note' && tab.targetPath && !get().docsByPath[tab.targetPath]) {
          void get().loadDocument(tab.targetPath);
        } else if (tab.kind === 'database' && tab.targetPath && !get().databasesByPath[tab.targetPath]) {
          void get().loadDatabase(tab.targetPath);
        } else if (tab.kind === 'graph') {
          void get().loadGlobalGraph();
        } else if (tab.kind === 'daily') {
          void get().loadDailyBundle(tab.dailyDate);
        } else if (tab.kind === 'spotlight' && tab.targetPath) {
          if (!get().docsByPath[tab.targetPath]) void get().loadDocument(tab.targetPath);
          void get().ensureThread('spotlight', tab.targetPath).then((th) => {
            get().hydrateSpotlightFromThread(tab.targetPath!, th);
          });
        } else if (tab.kind === 'split') {
          if (tab.targetPath && !get().docsByPath[tab.targetPath]) void get().loadDocument(tab.targetPath);
          if (tab.secondaryPath && !get().docsByPath[tab.secondaryPath]) void get().loadDocument(tab.secondaryPath);
        }
      },

      async closeTab(tabId) {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (tab?.kind === 'note' && tab.targetPath) {
          await get().flushSave(tab.targetPath);
        }
        set((s) => {
          const idx = s.tabs.findIndex((t) => t.id === tabId);
          if (idx === -1) return;
          s.tabs.splice(idx, 1);
          if (tab?.kind === 'note' && tab.targetPath) {
            s.mountedEditorLru = s.mountedEditorLru.filter((p) => p !== tab.targetPath);
          }
          if (s.activeTabId === tabId) {
            s.activeTabId = s.tabs[idx]?.id ?? s.tabs[idx - 1]?.id ?? null;
          }
        });
        const nextActive = get().tabs.find((t) => t.id === get().activeTabId);
        if (nextActive?.kind === 'note' && nextActive.targetPath) {
          set((s) => {
            s.mountedEditorLru = [
              nextActive.targetPath!,
              ...s.mountedEditorLru.filter((p) => p !== nextActive.targetPath),
            ].slice(0, MOUNTED_EDITOR_LRU_CAP);
          });
          if (!get().docsByPath[nextActive.targetPath]) {
            void get().loadDocument(nextActive.targetPath);
          }
        }
        get().persistWorkspace();
      },

      reorderTabs(activeId, overId) {
        if (activeId === overId) return;
        set((s) => {
          const from = s.tabs.findIndex((t) => t.id === activeId);
          const to = s.tabs.findIndex((t) => t.id === overId);
          if (from === -1 || to === -1) return;
          const [item] = s.tabs.splice(from, 1);
          s.tabs.splice(to, 0, item);
        });
        get().persistWorkspace();
      },

      navigateHistory(dir) {
        let switchedTab: WorkspaceTab | undefined;
        set((s) => {
          if (dir === 'back') {
            while (s.navBackStack.length > 0) {
              const target = s.navBackStack.pop()!;
              const found = s.tabs.find((t) => t.id === target);
              if (found && found.id !== s.activeTabId) {
                if (s.activeTabId) s.navForwardStack.push(s.activeTabId);
                s.activeTabId = target;
                switchedTab = found;
                break;
              }
            }
          } else if (dir === 'forward') {
            while (s.navForwardStack.length > 0) {
              const target = s.navForwardStack.pop()!;
              const found = s.tabs.find((t) => t.id === target);
              if (found && found.id !== s.activeTabId) {
                if (s.activeTabId) s.navBackStack.push(s.activeTabId);
                s.activeTabId = target;
                switchedTab = found;
                break;
              }
            }
          }
          if (switchedTab?.kind === 'note' && switchedTab.targetPath) {
            s.mountedEditorLru = [
              switchedTab.targetPath,
              ...s.mountedEditorLru.filter((p) => p !== switchedTab!.targetPath),
            ].slice(0, MOUNTED_EDITOR_LRU_CAP);
          }
        });
        if (!switchedTab) return;
        get().persistWorkspace();
        if (switchedTab.kind === 'note' && switchedTab.targetPath && !get().docsByPath[switchedTab.targetPath]) {
          void get().loadDocument(switchedTab.targetPath);
        } else if (
          switchedTab.kind === 'database' &&
          switchedTab.targetPath &&
          !get().databasesByPath[switchedTab.targetPath]
        ) {
          void get().loadDatabase(switchedTab.targetPath);
        } else if (switchedTab.kind === 'graph') {
          void get().loadGlobalGraph();
        } else if (switchedTab.kind === 'daily') {
          void get().loadDailyBundle(switchedTab.dailyDate);
        } else if (switchedTab.kind === 'spotlight' && switchedTab.targetPath) {
          if (!get().docsByPath[switchedTab.targetPath]) void get().loadDocument(switchedTab.targetPath);
          void get().ensureThread('spotlight', switchedTab.targetPath).then((th) => {
            get().hydrateSpotlightFromThread(switchedTab!.targetPath!, th);
          });
        } else if (switchedTab.kind === 'split') {
          if (switchedTab.targetPath && !get().docsByPath[switchedTab.targetPath]) {
            void get().loadDocument(switchedTab.targetPath);
          }
          if (switchedTab.secondaryPath && !get().docsByPath[switchedTab.secondaryPath]) {
            void get().loadDocument(switchedTab.secondaryPath);
          }
        }
      },

      persistWorkspace() {
        const s = get();
        if (!s.vault) return;
        const snap: WorkspaceSnapshot = {
          openTabs: s.tabs.map((t) => ({
            id: t.id,
            kind: t.kind,
            targetPath: t.targetPath,
            secondaryPath: t.secondaryPath,
            dailyDate: t.dailyDate,
            isPinned: t.isPinned,
          })),
          activeTabId: s.activeTabId,
          leftSidebarOpen: s.leftSidebarOpen,
          rightInspectorOpen: s.rightInspectorOpen,
          activeInspectorTab: s.activeInspectorTab,
        };
        void getApi().vault.saveWorkspace(snap);
      },

      async loadDocument(relPath) {
        const res = await getApi().vault.readNote({ relPath });
        if (!res.ok) return null;
        const doc = res.data;
        set((s) => {
          s.docsByPath[relPath] = {
            doc,
            liveBodyMarkdown: doc.bodyMarkdown,
            liveWordCount: doc.wordCount,
            isDirty: false,
            saveState: 'saved',
            conflictDisk: null,
            context: s.docsByPath[relPath]?.context ?? null,
            scrollTop: s.docsByPath[relPath]?.scrollTop ?? 0,
          };
          // §6.5.4 keep-alive: a background tab must not occupy one of the 5 slots.
          // Only the note that is currently on screen becomes a keep-alive candidate.
          const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
          if (activeTab?.targetPath === relPath) {
            s.mountedEditorLru = [relPath, ...s.mountedEditorLru.filter((p) => p !== relPath)].slice(
              0,
              MOUNTED_EDITOR_LRU_CAP,
            );
          }
          for (const t of s.tabs) {
            if (t.targetPath === relPath && (t.kind === 'note' || t.kind === 'spotlight')) {
              t.title = doc.title;
            }
          }
        });
        await get().refreshNoteContext(relPath);
        return doc;
      },

      async refreshNoteContext(relPath) {
        const res = await getApi().index.getNoteContext({ relPath });
        if (!res.ok) return;
        set((s) => {
          if (s.docsByPath[relPath]) s.docsByPath[relPath].context = res.data;
        });
      },

      markDirty(relPath, liveMarkdown, wordCount) {
        set((s) => {
          const entry = s.docsByPath[relPath];
          if (!entry) return;
          entry.liveBodyMarkdown = liveMarkdown;
          entry.liveWordCount = wordCount;
          entry.isDirty = true;
          entry.saveState = 'saving';
        });
      },

      setDocScrollTop(relPath, scrollTop) {
        set((s) => {
          const entry = s.docsByPath[relPath];
          if (entry) entry.scrollTop = scrollTop;
        });
      },

      focusNoteBlock(relPath, blockId) {
        set((s) => {
          const entry = s.docsByPath[relPath];
          if (entry) {
            entry.focusBlockId = blockId;
            s.focusBlockToken += 1;
          }
        });
      },

      async flushAllDirty() {
        const dirtyPaths = Object.entries(get().docsByPath)
          .filter(([, entry]) => entry.isDirty)
          .map(([relPath]) => relPath);
        await Promise.all(dirtyPaths.map((rp) => get().flushSave(rp)));
        const s = get();
        if (!s.vault) return;
        const snap: WorkspaceSnapshot = {
          openTabs: s.tabs.map((t) => ({
            id: t.id,
            kind: t.kind,
            targetPath: t.targetPath,
            secondaryPath: t.secondaryPath,
            dailyDate: t.dailyDate,
            isPinned: t.isPinned,
          })),
          activeTabId: s.activeTabId,
          leftSidebarOpen: s.leftSidebarOpen,
          rightInspectorOpen: s.rightInspectorOpen,
          activeInspectorTab: s.activeInspectorTab,
        };
        await getApi().vault.saveWorkspace(snap);
      },

      async flushSave(relPath) {
        const entry = get().docsByPath[relPath];
        if (!entry || !entry.isDirty) return;
        const res = await getApi().vault.writeNote({
          relPath,
          bodyMarkdown: entry.liveBodyMarkdown,
          expectedBaseHash: entry.doc.contentHash,
        });
        if (!res.ok) {
          set((s) => {
            if (s.docsByPath[relPath]) s.docsByPath[relPath].saveState = 'error';
          });
          return;
        }
        const data = res.data;
        set((s) => {
          const cur = s.docsByPath[relPath];
          if (!cur) return;
          if (data.status === 'saved') {
            cur.doc.contentHash = data.contentHash;
            cur.doc.mtimeMs = data.mtimeMs;
            cur.doc.bodyMarkdown = cur.liveBodyMarkdown;
            cur.isDirty = false;
            cur.saveState = 'saved';
          } else if (data.status === 'merged') {
            cur.doc.contentHash = data.contentHash;
            cur.doc.mtimeMs = data.mtimeMs;
            cur.doc.bodyMarkdown = data.mergedBodyMarkdown;
            cur.doc.frontmatter = data.mergedFrontmatter;
            cur.liveBodyMarkdown = data.mergedBodyMarkdown;
            cur.isDirty = false;
            cur.saveState = 'merged';
          } else if (data.status === 'conflict') {
            cur.saveState = 'conflict';
            cur.conflictDisk = {
              bodyMarkdown: data.diskBodyMarkdown,
              frontmatter: data.diskFrontmatter,
              diskHash: data.diskHash,
            };
          }
        });
        void get().refreshNoteContext(relPath);
      },

      async patchProperty(relPath, key, value) {
        const res = await getApi().vault.patchFrontmatter({ relPath, patch: { [key]: value } });
        if (!res.ok) return;
        set((s) => {
          const cur = s.docsByPath[relPath];
          if (!cur) return;
          cur.doc.frontmatter = res.data.frontmatter;
          cur.doc.contentHash = res.data.contentHash;
          if (key === 'title' && typeof value === 'string') {
            cur.doc.title = value;
            for (const t of s.tabs) if (t.targetPath === relPath) t.title = value;
          }
        });
        void get().refreshTreeAndTags();
        void get().refreshNoteContext(relPath);
      },

      async resolveNoteConflict(relPath, resolution) {
        const cur = get().docsByPath[relPath];
        if (!cur) return;
        const res = await getApi().vault.resolveConflict({
          relPath,
          resolution,
          editorBody: cur.liveBodyMarkdown,
        });
        if (!res.ok) return;
        set((s) => {
          const entry = s.docsByPath[relPath];
          if (!entry) return;
          entry.doc = res.data;
          entry.liveBodyMarkdown = res.data.bodyMarkdown;
          entry.isDirty = false;
          entry.saveState = 'saved';
          entry.conflictDisk = null;
        });
        void get().refreshTreeAndTags();
      },

      async createAndOpenNote(folder = '', title = 'Untitled Note') {
        const res = await getApi().vault.createNote({ folder, title });
        if (!res.ok) return;
        await get().refreshTreeAndTags();
        await get().openNoteTab(res.data.relPath);
      },

      toggleLeftSidebar() {
        set((s) => {
          s.leftSidebarOpen = !s.leftSidebarOpen;
        });
        get().persistWorkspace();
      },

      toggleRightInspector(tab) {
        set((s) => {
          if (tab && s.activeInspectorTab !== tab) {
            s.rightInspectorOpen = true;
            s.activeInspectorTab = tab;
          } else {
            s.rightInspectorOpen = !s.rightInspectorOpen;
          }
        });
        get().persistWorkspace();
      },

      setInspectorTab(tab) {
        set((s) => {
          s.activeInspectorTab = tab;
          s.rightInspectorOpen = true;
        });
        get().persistWorkspace();
      },

      setFocusMode(enabled) {
        set((s) => {
          s.focusMode = enabled;
        });
      },

      toggleSplitSyncScroll() {
        set((s) => {
          s.splitSyncScroll = !s.splitSyncScroll;
        });
      },

      async setSplitSecondaryPath(tabId, secondaryPath) {
        set((s) => {
          const tab = s.tabs.find((t) => t.id === tabId && t.kind === 'split');
          if (tab) tab.secondaryPath = secondaryPath;
        });
        get().persistWorkspace();
        if (!get().docsByPath[secondaryPath]) {
          await get().loadDocument(secondaryPath);
        }
      },

      openSettings(section = 'ai-engine') {
        set((s) => {
          s.settingsModal = { open: true, section };
        });
      },

      closeSettings() {
        set((s) => {
          s.settingsModal.open = false;
        });
      },

      swapSplitPanes(tabId) {
        let swapped = false;
        set((s) => {
          const tab = s.tabs.find((t) => t.id === tabId && t.kind === 'split');
          if (!tab || !tab.secondaryPath) return;
          const prevPrimary = tab.targetPath;
          tab.targetPath = tab.secondaryPath;
          tab.secondaryPath = prevPrimary;
          swapped = true;
        });
        if (swapped) get().persistWorkspace();
      },

      async refreshAIStatus() {
        const res = await getApi().ai.getStatus();
        if (res.ok) set((s) => { s.aiStatus = res.data; });
      },

      toggleScope(scope) {
        set((s) => {
          const exists = s.activeScopes.includes(scope);
          if (exists && s.activeScopes.length > 1) {
            s.activeScopes = s.activeScopes.filter((x) => x !== scope);
          } else if (!exists) {
            s.activeScopes.push(scope);
          }
        });
      },

      async ensureThread(kind, noteRelPath, secondaryRelPath, anchor) {
        const key = `${kind}:${noteRelPath ?? ''}:${secondaryRelPath ?? ''}`;
        const res = unwrap(
          await getApi().ai.getOrCreateThread({
            kind,
            noteRelPath,
            secondaryRelPath,
            initialAnchor: anchor,
          }),
        );
        set((s) => {
          s.threadsById[res.threadId] = res;
          s.activeThreadByKey[key] = res.threadId;
        });
        return res;
      },

      async sendThreadMessage(threadId, prompt, noteRelPath, secondaryRelPath, activeAnchor) {
        const docState = noteRelPath ? get().docsByPath[noteRelPath] : undefined;
        const scope = {
          scopes: get().activeScopes,
          currentNotePath: noteRelPath,
          secondaryNotePath: secondaryRelPath,
        };
        const tempUserMsgId = `local-${Date.now()}`;
        set((s) => {
          const t = s.threadsById[threadId];
          if (t) {
            t.messages.push({
              messageId: tempUserMsgId,
              threadId,
              role: 'user',
              content: prompt,
              citations: [],
              spotlight: null,
              status: 'done',
              createdAt: Date.now(),
            });
          }
        });

        const res = await getApi().ai.sendMessage({
          threadId,
          prompt,
          scope,
          editorSnapshot: docState
            ? { relPath: docState.doc.relPath, bodyMarkdown: docState.liveBodyMarkdown }
            : undefined,
          activeAnchor,
        });
        if (!res.ok) {
          set((s) => {
            const t = s.threadsById[threadId];
            if (t) {
              t.messages.push({
                messageId: `err-${Date.now()}`,
                threadId,
                role: 'assistant',
                content: res.error.message,
                citations: [],
                spotlight: null,
                status: 'error',
                errorCode: res.error.code,
                createdAt: Date.now(),
              });
            }
          });
          return;
        }
        const { streamId, assistantMessageId } = res.data;
        set((s) => {
          s.streamsById[streamId] = { text: '', citations: [], active: true };
          s.streamMetaById[streamId] = { threadId, messageId: assistantMessageId };
          const t = s.threadsById[threadId];
          if (t) {
            t.messages.push({
              messageId: assistantMessageId,
              threadId,
              role: 'assistant',
              content: '',
              citations: [],
              spotlight: null,
              status: 'streaming',
              createdAt: Date.now() + 1,
            });
          }
        });
      },

      async startInlineEdit(opts) {
        const res = await getApi().ai.startInlineEdit({
          relPath: opts.relPath,
          action: opts.action,
          customInstruction: opts.customInstruction,
          selectionMarkdown: opts.selectionMarkdown,
          surroundingContext: opts.surroundingContext,
        });
        if (!res.ok) return;
        const { streamId } = res.data;
        set((s) => {
          s.streamsById[streamId] = { text: '', citations: [], active: true };
          s.inlineEdit = {
            active: true,
            noteRelPath: opts.relPath,
            pmFrom: opts.pmFrom,
            pmTo: opts.pmTo,
            originalText: opts.selectionMarkdown,
            streamId,
          };
        });
      },

      clearInlineEdit() {
        const sid = get().inlineEdit.streamId;
        if (sid) void getApi().ai.cancelStream({ streamId: sid });
        set((s) => {
          s.inlineEdit = { active: false, noteRelPath: null, pmFrom: 0, pmTo: 0, originalText: '', streamId: null };
        });
      },

      async cancelStream(streamId) {
        await getApi().ai.cancelStream({ streamId });
        set((s) => {
          if (s.streamsById[streamId]) s.streamsById[streamId].active = false;
        });
      },

      requestContextualAI() {
        const active = get().tabs.find((t) => t.id === get().activeTabId);
        const hasNoteEditor = active?.kind === 'note' && Boolean(active.targetPath);
        if (hasNoteEditor) {
          // Branch (1)/(2): a note editor owns the request (selection -> Inline AI bar,
          // collapsed caret -> Sentence Spotlight). The editor consumes the token.
          set((s) => {
            s.pendingInlineAiTrigger += 1;
          });
          return;
        }
        // Branch (3): outside the editor -> focus the Inspector AI Copilot input.
        set((s) => {
          s.activeInspectorTab = 'ai';
          s.rightInspectorOpen = true;
          s.pendingInspectorFocusToken += 1;
          s.aiInspectorTabId = s.activeTabId;
        });
        get().persistWorkspace();
      },

      consumeInlineAiTrigger() {
        set((s) => {
          s.consumedInlineAiTrigger = s.pendingInlineAiTrigger;
        });
      },

      async activateSpotlightFromCaret(noteRelPath, anchor, paraNumber) {
        const thread = await get().ensureThread('spotlight', noteRelPath, undefined, anchor);
        set((s) => {
          s.spotlight = {
            noteRelPath,
            threadId: thread.threadId,
            anchorId: thread.activeAnchor?.anchorId ?? `local-${Date.now()}`,
            anchor,
            paragraphBadge: `Para ${paraNumber} · Highlighted`,
            resolutionStatus: 'resolved',
            previewDiff: false,
          };
        });
        await get().openViewTab('spotlight', {
          targetPath: noteRelPath,
          title: 'AI Sentence Spotlight',
        });
      },

      hydrateSpotlightFromThread(relPath, thread) {
        if (!thread.activeAnchor || thread.activeAnchor.state === 'dismissed') return;
        const cur = get().spotlight;
        if (cur.noteRelPath === relPath && cur.anchor && cur.anchorId === thread.activeAnchor.anchorId) return;
        set((s) => {
          s.spotlight = {
            noteRelPath: relPath,
            threadId: thread.threadId,
            anchorId: thread.activeAnchor!.anchorId,
            anchor: thread.activeAnchor!,
            paragraphBadge: cur.noteRelPath === relPath ? cur.paragraphBadge : 'Anchored Sentence',
            resolutionStatus: 'resolved',
            previewDiff: false,
          };
        });
      },

      setSpotlightFromAI(noteRelPath, anchorId, spotlight) {
        set((s) => {
          s.spotlight = {
            ...s.spotlight,
            noteRelPath,
            anchorId,
            anchor: spotlight,
            resolutionStatus: 'resolved',
            previewDiff: false,
          };
        });
      },

      setSpotlightPreviewDiff(enabled) {
        set((s) => {
          s.spotlight.previewDiff = enabled;
        });
      },

      setSpotlightResolution(status) {
        set((s) => {
          s.spotlight.resolutionStatus = status;
        });
      },

      requestApplySpotlightReplacement(noteRelPath, replacement) {
        set((s) => {
          s.pendingSpotlightApply = {
            token: (s.pendingSpotlightApply?.token ?? 0) + 1,
            noteRelPath,
            replacement,
          };
        });
      },

      clearPendingSpotlightApply() {
        set((s) => {
          s.pendingSpotlightApply = null;
        });
      },

      async dismissSpotlight(state = 'dismissed') {
        const anchorId = get().spotlight.anchorId;
        if (anchorId && !anchorId.startsWith('local-')) {
          await getApi().ai.updateAnchorState({ anchorId, state });
        }
        set((s) => {
          s.spotlight = {
            noteRelPath: null,
            threadId: null,
            anchorId: null,
            anchor: null,
            paragraphBadge: null,
            resolutionStatus: 'idle',
            previewDiff: false,
          };
        });
      },

      async loadDatabase(relPath) {
        const s = get();
        const res = await getApi().db.load({
          relPath,
          viewId: s.activeViewIdByDb[relPath],
          runtimeFilter: s.runtimeFiltersByDb[relPath],
          runtimeSort: s.runtimeSortsByDb[relPath],
        });
        if (!res.ok) return;
        set((st) => {
          st.databasesByPath[relPath] = res.data;
          if (!st.activeViewIdByDb[relPath] && res.data.views[0]) {
            st.activeViewIdByDb[relPath] = res.data.views[0].id;
          }
        });
      },

      setDatabaseView(relPath, viewId) {
        set((s) => {
          s.activeViewIdByDb[relPath] = viewId;
        });
        void get().loadDatabase(relPath);
      },

      async setDatabaseFilters(relPath, filters) {
        set((s) => {
          s.runtimeFiltersByDb[relPath] = filters;
        });
        await get().loadDatabase(relPath);
      },

      async setDatabaseSorts(relPath, sorts) {
        set((s) => {
          s.runtimeSortsByDb[relPath] = sorts;
        });
        await get().loadDatabase(relPath);
      },

      async updateDatabaseCell(dbId, relPath, noteRelPath, columnId, value) {
        // Optimistic update
        set((s) => {
          const db = s.databasesByPath[relPath];
          const row = db?.rows.find((r) => r.noteRelPath === noteRelPath);
          if (row) row.cells[columnId] = value;
        });
        const res = await getApi().db.updateCell({ dbId, noteRelPath, columnId, value });
        if (res.ok) {
          await get().loadDatabase(relPath);
        }
      },

      async createDatabaseEntry(dbId, relPath, title, initialCells) {
        const res = await getApi().db.createEntry({ dbId, title, initialCells });
        if (res.ok) {
          await get().refreshTreeAndTags();
          await get().loadDatabase(relPath);
        }
      },

      async runDatabaseAutofill(dbId, columnId, onlyStale = true) {
        await getApi().db.runAutofill({ dbId, columnId, onlyStale });
      },

      async openAutoOrganize(dbId) {
        set((s) => {
          s.organizeModal = { open: true, dbId, loading: true, proposals: [] };
        });
        const res = await getApi().db.proposeAutoOrganize({ dbId });
        set((s) => {
          s.organizeModal.loading = false;
          s.organizeModal.proposals = res.ok ? res.data.proposals : [];
        });
      },

      async applyAutoOrganize(dbId, relPath, accepted) {
        await getApi().db.applyAutoOrganize({ dbId, accepted });
        set((s) => {
          s.organizeModal = { open: false, dbId: null, loading: false, proposals: [] };
        });
        await get().loadDatabase(relPath);
      },

      closeAutoOrganize() {
        set((s) => {
          s.organizeModal = { open: false, dbId: null, loading: false, proposals: [] };
        });
      },

      openPalette(filter = 'ask_ai', query = '') {
        set((s) => {
          s.palette.isOpen = true;
          s.palette.filter = filter;
          s.palette.query = query;
          s.palette.selectedIndex = 0;
        });
        void get().setPaletteQuery(query);
      },

      closePalette() {
        const sid = get().palette.instantStreamId;
        if (sid) void getApi().ai.cancelStream({ streamId: sid });
        set((s) => {
          s.palette.isOpen = false;
          s.palette.instantStreamId = null;
        });
      },

      setPaletteFilter(filter) {
        set((s) => {
          s.palette.filter = filter;
          s.palette.selectedIndex = 0;
        });
        void get().setPaletteQuery(get().palette.query);
      },

      async setPaletteQuery(query) {
        set((s) => {
          s.palette.query = query;
          s.palette.selectedIndex = 0;
          s.palette.querySeq += 1;
        });
        const seq = get().palette.querySeq;
        const filter = get().palette.filter;
        const scope = filter === 'databases' ? 'databases' : filter === 'notes' ? 'notes' : 'all';
        const res = await getApi().index.search({ query, scope, limit: 100 });
        if (!res.ok) return;
        // A newer keystroke already superseded this response -> drop the stale payload.
        if (get().palette.querySeq !== seq) return;
        set((s) => {
          s.palette.searchHits = res.data;
        });
        const firstNote = res.data.find((h) => h.kind === 'note');
        if (firstNote) {
          const noteRes = await getApi().vault.readNote({ relPath: firstNote.relPath });
          if (!noteRes.ok) return;
          if (get().palette.querySeq !== seq) return;
          set((s) => {
            s.palette.previewNote = noteRes.data;
          });
        }
      },

      setPaletteSelectedIndex(idx) {
        set((s) => {
          s.palette.selectedIndex = idx;
        });
        const seq = get().palette.querySeq;
        const hit = get().palette.searchHits[idx];
        if (hit && hit.kind === 'note') {
          void getApi()
            .vault.readNote({ relPath: hit.relPath })
            .then((res) => {
              if (!res.ok) return;
              if (get().palette.querySeq !== seq) return;
              set((s) => { s.palette.previewNote = res.data; });
            });
        }
      },

      async runAskVaultInstant(query) {
        if (!query.trim() || !get().aiStatus.chatConfigured) return;
        const prev = get().palette.instantStreamId;
        if (prev) void getApi().ai.cancelStream({ streamId: prev });
        const res = await getApi().ai.askVaultInstant({ query });
        if (!res.ok) return;
        const { streamId, sources } = res.data;
        set((s) => {
          s.streamsById[streamId] = { text: '', citations: sources, active: true };
          s.palette.instantStreamId = streamId;
          s.palette.instantSources = sources;
        });
      },

      async loadGlobalGraph() {
        const g = get().graph;
        const res = await getApi().index.getGlobalGraph({
          query: g.query,
          tags: g.selectedTags,
          includeSemantic: g.includeSemantic,
          includeOrphans: g.includeOrphans,
        });
        if (res.ok) {
          set((s) => {
            s.graph.snapshot = res.data;
            if (!s.graph.selectedNodePathKey && res.data.nodes[0]) {
              const center = res.data.nodes.reduce((best, n) => (n.degree > best.degree ? n : best), res.data.nodes[0]);
              s.graph.selectedNodePathKey = center.pathKey;
            }
          });
        }
      },

      updateGraphFilter(patch) {
        set((s) => {
          Object.assign(s.graph, patch);
        });
        if (
          'query' in patch ||
          'selectedTags' in patch ||
          'includeSemantic' in patch ||
          'includeOrphans' in patch
        ) {
          void get().loadGlobalGraph();
        }
      },

      async loadDailyBundle(date) {
        const target = date ?? get().daily.activeDate ?? todayIso();
        const res = await getApi().index.getDailyBundle({ date: target });
        if (res.ok) {
          set((s) => {
            s.daily.activeDate = target;
            s.daily.bundle = res.data;
          });
          await get().refreshTreeAndTags();
        }
      },

      async toggleDailyTask(noteRelPath, blockId, itemOrdinal, checked) {
        await getApi().vault.toggleTask({ relPath: noteRelPath, blockId, itemOrdinal, checked });
        await get().loadDailyBundle(get().daily.activeDate);
      },

      async generateDailyBriefing(force = false) {
        if (!get().aiStatus.chatConfigured) return;
        const date = get().daily.activeDate;
        const res = await getApi().ai.generateDailyBriefing({ date, force });
        if (!res.ok) return;
        set((s) => {
          s.streamsById[res.data.streamId] = { text: '', citations: [], active: true };
          s.daily.briefingStreamId = res.data.streamId;
        });
      },

      async toggleBriefingCollapsed() {
        const b = get().daily.bundle;
        if (!b || !b.cachedBriefing) return;
        const next = !b.cachedBriefing.collapsed;
        set((s) => {
          if (s.daily.bundle?.cachedBriefing) {
            s.daily.bundle.cachedBriefing.collapsed = next;
          }
        });
        await getApi().ai.setBriefingCollapsed({ date: b.date, collapsed: next });
      },

      async updateSettings(patch) {
        const res = await getApi().settings.update(patch);
        if (res.ok) {
          applyAppearanceTokens(res.data);
          set((s) => { s.settings = res.data; });
        }
      },

      async updateProvider(id, config, apiKey) {
        const res = await getApi().settings.updateProvider({ id, config, apiKey });
        if (res.ok) {
          set((s) => { s.settings = res.data; });
          await get().refreshAIStatus();
        }
      },
    })),
  ),
);
