import type { FolioError, Result, Unsubscribe } from '../types/result';
import type { NoteDocument, VaultInfo, VaultTreeNode, WorkspaceSnapshot, WriteNoteResult } from '../types/vault';
import type {
  DailyBundle,
  GraphSnapshot,
  NoteContextPayload,
  NoteSummary,
  SearchHit,
} from '../types/index';
import type {
  AutoOrganizeProposal,
  DatabaseListItem,
  DatabasePayload,
  DatabaseRow,
  DbColumnSchema,
  DbFilterRule,
  DbSortRule,
  DbViewSpec,
} from '../types/db';
import type {
  AIProviderId,
  AIScopeSpec,
  AIStatus,
  AIThread,
  Citation,
  InlineEditAction,
  SpotlightPayload,
  TextQuoteAnchor,
} from '../types/ai';
import type { AppSettings, ProviderConfig, ProviderTestResult } from '../types/settings';

export interface InvokeMap {
  'vault:open': { req: { rootPath: string }; res: { vault: VaultInfo; workspace: WorkspaceSnapshot } };
  'vault:pickAndOpen': {
    req: { createSample?: boolean };
    res: { vault: VaultInfo; workspace: WorkspaceSnapshot } | null;
  };
  'vault:getCurrent': { req: void; res: { vault: VaultInfo; workspace: WorkspaceSnapshot } | null };
  'vault:saveWorkspace': { req: WorkspaceSnapshot; res: void };
  'vault:getTree': { req: void; res: VaultTreeNode[] };
  'vault:readNote': { req: { relPath: string }; res: NoteDocument };
  'vault:writeNote': {
    req: { relPath: string; bodyMarkdown: string; expectedBaseHash: string };
    res: WriteNoteResult;
  };
  'vault:patchFrontmatter': {
    req: { relPath: string; patch: Record<string, unknown>; deletions?: string[] };
    res: { contentHash: string; frontmatter: Record<string, unknown> };
  };
  'vault:toggleTask': {
    req: { relPath: string; blockId: string; itemOrdinal: number; checked: boolean };
    res: { contentHash: string };
  };
  'vault:createNote': {
    req: {
      folder: string;
      title: string;
      initialBody?: string;
      frontmatter?: Record<string, unknown>;
      template?: 'blank' | 'meeting' | 'daily';
    };
    res: NoteDocument;
  };
  'vault:createFolder': { req: { relPath: string }; res: { relPath: string } };
  'vault:renameEntry': {
    req: { oldRelPath: string; newRelPath: string; rewriteLinks: boolean };
    res: { newRelPath: string; rewrittenFiles: number };
  };
  'vault:trashEntry': { req: { relPath: string }; res: void };
  'vault:saveAsset': {
    req: { filename: string; bytes: Uint8Array; forNoteRelPath: string };
    res: { assetRelPath: string; markdownSyntax: string };
  };
  'vault:resolveConflict': {
    req: { relPath: string; resolution: 'keep_editor' | 'accept_disk' | 'save_both'; editorBody?: string };
    res: NoteDocument;
  };

  'index:listNotes': { req: { folder?: string; tag?: string; limit?: number }; res: NoteSummary[] };
  'index:listTags': { req: void; res: Array<{ tag: string; count: number }> };
  'index:getNoteContext': { req: { relPath: string }; res: NoteContextPayload };
  'index:resolveWikiLink': {
    req: { fromRelPath: string; rawTarget: string };
    res: {
      exists: boolean;
      resolvedRelPath: string | null;
      summary: NoteSummary | null;
      targetHeading?: string;
      targetBlockId?: string;
    };
  };
  'index:suggestWikiTargets': {
    req: { query: string; fromRelPath: string; limit?: number };
    res: Array<{ relPath: string; title: string; folder: string; matchedAlias?: string }>;
  };
  'index:search': {
    req: { query: string; scope: 'all' | 'notes' | 'databases'; tag?: string; limit?: number };
    res: SearchHit[];
  };
  'index:getGlobalGraph': {
    req: { query?: string; tags?: string[]; includeSemantic: boolean; includeOrphans: boolean };
    res: GraphSnapshot;
  };
  'index:getDailyBundle': { req: { date: string }; res: DailyBundle };
  'index:rebuild': { req: { reEmbed: boolean }; res: { started: true } };

  'db:list': { req: void; res: DatabaseListItem[] };
  'db:load': {
    req: { relPath: string; viewId?: string; runtimeFilter?: DbFilterRule[]; runtimeSort?: DbSortRule[] };
    res: DatabasePayload;
  };
  'db:create': {
    req: { folder: string; name: string; sourceFolders: string[]; includeTag?: string };
    res: DatabasePayload;
  };
  'db:updateCell': {
    req: { dbId: string; noteRelPath: string; columnId: string; value: unknown };
    res: { updatedRow: DatabaseRow };
  };
  'db:createEntry': {
    req: { dbId: string; title: string; initialCells?: Record<string, unknown> };
    res: { note: NoteDocument; row: DatabaseRow };
  };
  'db:saveViewSpec': { req: { dbId: string; view: DbViewSpec }; res: void };
  'db:saveColumnSchema': { req: { dbId: string; columns: DbColumnSchema[] }; res: void };
  'db:runAutofill': {
    req: { dbId: string; columnId: string; noteRelPaths?: string[]; onlyStale: boolean };
    res: { jobId: string; queuedCount: number };
  };
  'db:proposeAutoOrganize': { req: { dbId: string }; res: { proposals: AutoOrganizeProposal[] } };
  'db:applyAutoOrganize': {
    req: { dbId: string; accepted: Array<{ noteRelPath: string; patch: Record<string, unknown> }> };
    res: { updatedCount: number };
  };

  'ai:getStatus': { req: void; res: AIStatus };
  'ai:getOrCreateThread': {
    req: {
      kind: AIThread['kind'];
      noteRelPath?: string;
      secondaryRelPath?: string;
      initialAnchor?: TextQuoteAnchor;
    };
    res: AIThread;
  };
  'ai:sendMessage': {
    req: {
      threadId: string;
      prompt: string;
      scope: AIScopeSpec;
      editorSnapshot?: { relPath: string; bodyMarkdown: string };
      activeAnchor?: TextQuoteAnchor;
    };
    res: { streamId: string; assistantMessageId: string };
  };
  'ai:startInlineEdit': {
    req: {
      relPath: string;
      action: InlineEditAction;
      customInstruction?: string;
      selectionMarkdown: string;
      surroundingContext: string;
    };
    res: { streamId: string };
  };
  'ai:askVaultInstant': { req: { query: string }; res: { streamId: string; sources: Citation[] } };
  'ai:generateDailyBriefing': { req: { date: string; force: boolean }; res: { streamId: string } };
  'ai:setBriefingCollapsed': { req: { date: string; collapsed: boolean }; res: void };
  'ai:cancelStream': { req: { streamId: string }; res: void };
  'ai:updateAnchorState': {
    req: { anchorId: string; state: 'applied' | 'noted' | 'dismissed' };
    res: void;
  };

  'settings:get': { req: void; res: AppSettings };
  'settings:update': {
    req: Partial<Omit<AppSettings, 'providers' | 'recentVaults' | 'secrets'>>;
    res: AppSettings;
  };
  'settings:updateProvider': {
    req: {
      id: AIProviderId;
      config: Partial<Omit<ProviderConfig, 'id' | 'hasApiKey'>>;
      apiKey?: string | null;
    };
    res: AppSettings;
  };
  'settings:testProvider': { req: { id: AIProviderId }; res: ProviderTestResult };

  'app:getInfo': { req: void; res: { version: string; platform: 'win32' | 'darwin' | 'linux'; arch: string } };
  'app:revealInFileManager': { req: { relPath: string }; res: void };
  'app:openExternal': { req: { url: string }; res: void };
}

export interface EventMap {
  'vault:changed': {
    changes: Array<
      | { kind: 'add' | 'change' | 'unlink'; entryKind: 'note' | 'database'; relPath: string; pathKey: string }
      | {
          kind: 'rename';
          entryKind: 'note' | 'database';
          oldRelPath: string;
          newRelPath: string;
          oldPathKey: string;
          newPathKey: string;
        }
    >;
  };
  'index:progress': {
    phase: 'scanning' | 'indexing' | 'embedding' | 'idle';
    completed: number;
    total: number;
  };
  'index:updated': {
    affectedPathKeys: string[];
    noteCount: number;
    tagsChanged: boolean;
    graphChanged: boolean;
  };
  'db:autofill-progress': {
    jobId: string;
    dbId: string;
    columnId: string;
    noteRelPath: string;
    status: 'running' | 'done' | 'error';
    value?: string;
    completed: number;
    total: number;
  };
  'ai:stream':
    | { streamId: string; type: 'delta'; textDelta: string }
    | { streamId: string; type: 'citations'; citations: Citation[] }
    | { streamId: string; type: 'spotlight'; anchorId: string; spotlight: SpotlightPayload }
    | { streamId: string; type: 'done'; fullText: string; messageId?: string }
    | { streamId: string; type: 'error'; error: FolioError };
  'ai:status-changed': AIStatus;
  'settings:changed': AppSettings;
  'app:menu-command': { commandId: string };
}

type Call<K extends keyof InvokeMap> = InvokeMap[K]['req'] extends void
  ? () => Promise<Result<InvokeMap[K]['res']>>
  : (req: InvokeMap[K]['req']) => Promise<Result<InvokeMap[K]['res']>>;

export interface FolioAPI {
  vault: {
    open: Call<'vault:open'>;
    pickAndOpen: Call<'vault:pickAndOpen'>;
    getCurrent: Call<'vault:getCurrent'>;
    saveWorkspace: Call<'vault:saveWorkspace'>;
    getTree: Call<'vault:getTree'>;
    readNote: Call<'vault:readNote'>;
    writeNote: Call<'vault:writeNote'>;
    patchFrontmatter: Call<'vault:patchFrontmatter'>;
    toggleTask: Call<'vault:toggleTask'>;
    createNote: Call<'vault:createNote'>;
    createFolder: Call<'vault:createFolder'>;
    renameEntry: Call<'vault:renameEntry'>;
    trashEntry: Call<'vault:trashEntry'>;
    saveAsset: Call<'vault:saveAsset'>;
    resolveConflict: Call<'vault:resolveConflict'>;
  };
  index: {
    listNotes: Call<'index:listNotes'>;
    listTags: Call<'index:listTags'>;
    getNoteContext: Call<'index:getNoteContext'>;
    resolveWikiLink: Call<'index:resolveWikiLink'>;
    suggestWikiTargets: Call<'index:suggestWikiTargets'>;
    search: Call<'index:search'>;
    getGlobalGraph: Call<'index:getGlobalGraph'>;
    getDailyBundle: Call<'index:getDailyBundle'>;
    rebuild: Call<'index:rebuild'>;
  };
  db: {
    list: Call<'db:list'>;
    load: Call<'db:load'>;
    create: Call<'db:create'>;
    updateCell: Call<'db:updateCell'>;
    createEntry: Call<'db:createEntry'>;
    saveViewSpec: Call<'db:saveViewSpec'>;
    saveColumnSchema: Call<'db:saveColumnSchema'>;
    runAutofill: Call<'db:runAutofill'>;
    proposeAutoOrganize: Call<'db:proposeAutoOrganize'>;
    applyAutoOrganize: Call<'db:applyAutoOrganize'>;
  };
  ai: {
    getStatus: Call<'ai:getStatus'>;
    getOrCreateThread: Call<'ai:getOrCreateThread'>;
    sendMessage: Call<'ai:sendMessage'>;
    startInlineEdit: Call<'ai:startInlineEdit'>;
    askVaultInstant: Call<'ai:askVaultInstant'>;
    generateDailyBriefing: Call<'ai:generateDailyBriefing'>;
    setBriefingCollapsed: Call<'ai:setBriefingCollapsed'>;
    cancelStream: Call<'ai:cancelStream'>;
    updateAnchorState: Call<'ai:updateAnchorState'>;
  };
  settings: {
    get: Call<'settings:get'>;
    update: Call<'settings:update'>;
    updateProvider: Call<'settings:updateProvider'>;
    testProvider: Call<'settings:testProvider'>;
  };
  app: {
    getInfo: Call<'app:getInfo'>;
    revealInFileManager: Call<'app:revealInFileManager'>;
    openExternal: Call<'app:openExternal'>;
  };
  events: {
    on<K extends keyof EventMap>(channel: K, handler: (payload: EventMap[K]) => void): Unsubscribe;
  };
}

declare global {
  interface Window {
    readonly folioAPI: FolioAPI;
  }
}
